#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <dwmapi.h>
#include <d3d11.h>
#include <dxgi.h>
#include <wincodec.h>
#include <windows.graphics.capture.interop.h>
#include <windows.graphics.directx.direct3d11.interop.h>
#include <winrt/Windows.Foundation.h>
#include <winrt/Windows.Graphics.Capture.h>
#include <winrt/Windows.Graphics.DirectX.Direct3D11.h>
#include <algorithm>
#include <chrono>
#include <cmath>
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

using namespace winrt;
using namespace winrt::Windows::Graphics;
using namespace winrt::Windows::Graphics::Capture;
using namespace winrt::Windows::Graphics::DirectX;
using Clock = std::chrono::steady_clock;

// Private pipe grammar: ID<TAB>verb<TAB>bounded scalar arguments. Text is UTF-16 hex.
// The only path is supplied once by the trusted backend, never by a pipe command.
struct Failure { const char* code; };
void require(bool condition, const char* code) { if (!condition) throw Failure{code}; }
void check(HRESULT result) { require(SUCCEEDED(result), "capture_unavailable"); }
struct Image { int width = 0, height = 0; std::vector<BYTE> pixels; };

std::wstring firefoxPath() {
    for (const wchar_t* path : { L"C:\\Program Files\\Mozilla Firefox\\firefox.exe", L"C:\\Program Files (x86)\\Mozilla Firefox\\firefox.exe" }) {
        const DWORD attributes = GetFileAttributesW(path);
        if (attributes != INVALID_FILE_ATTRIBUTES && !(attributes & FILE_ATTRIBUTE_DIRECTORY)) return path;
    }
    throw Failure{"firefox_unavailable"};
}

bool verifiedWindow(HWND window, const std::wstring& executable) {
    if (!IsWindow(window) || GetAncestor(window, GA_ROOT) != window) return false;
    wchar_t name[128]{};
    if (!GetClassNameW(window, name, 128) || wcscmp(name, L"MozillaWindowClass")) return false;
    DWORD pid = 0; GetWindowThreadProcessId(window, &pid);
    HANDLE process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid);
    if (!process) return false;
    wchar_t binary[32768]{}; DWORD size = 32768;
    const bool matches = QueryFullProcessImageNameW(process, 0, binary, &size) && !_wcsicmp(binary, executable.c_str());
    CloseHandle(process); return matches;
}

struct Search { const std::wstring* executable; HWND result = nullptr; };
BOOL CALLBACK findWindow(HWND window, LPARAM parameter) {
    auto& search = *reinterpret_cast<Search*>(parameter);
    if (IsWindowVisible(window) && !GetWindow(window, GW_OWNER) && verifiedWindow(window, *search.executable)) {
        search.result = window; return FALSE;
    }
    return TRUE;
}

HWND attach(const std::wstring& executable, bool existingOnly) {
    Search search{&executable}; EnumWindows(findWindow, reinterpret_cast<LPARAM>(&search));
    if (search.result) return search.result;
    require(!existingOnly, "firefox_unavailable");
    std::wstring command = L"\"" + executable + L"\" --new-window about:blank";
    STARTUPINFOW startup{}; startup.cb = sizeof(startup);
    startup.dwFlags = STARTF_USESHOWWINDOW; startup.wShowWindow = SW_SHOWNOACTIVATE;
    PROCESS_INFORMATION process{};
    require(CreateProcessW(executable.c_str(), command.data(), nullptr, nullptr, FALSE,
        CREATE_NO_WINDOW, nullptr, nullptr, &startup, &process) != FALSE, "firefox_unavailable");
    CloseHandle(process.hThread); CloseHandle(process.hProcess);
    // Firefox owns its window/process. This helper never closes or terminates either.
    const auto deadline = Clock::now() + std::chrono::seconds(8);
    do {
        EnumWindows(findWindow, reinterpret_cast<LPARAM>(&search));
        if (search.result) return search.result;
        Sleep(40);
    } while (Clock::now() < deadline);
    throw Failure{"firefox_unavailable"};
}

RECT clientRect(HWND window, const std::wstring& executable, DWORD ownerPid) {
    require(verifiedWindow(window, executable), "firefox_closed");
    DWORD currentPid = 0; GetWindowThreadProcessId(window, &currentPid);
    require(currentPid == ownerPid, "firefox_closed");
    require(!IsIconic(window) && IsWindowVisible(window), "firefox_minimized");
    RECT rect{}; require(GetClientRect(window, &rect) != FALSE, "capture_unavailable");
    const auto pixels = static_cast<long long>(rect.right) * rect.bottom;
    require(rect.right > 0 && rect.bottom > 0 && rect.right <= 16384 && rect.bottom <= 16384 && pixels <= 32000000, "capture_unavailable");
    return rect;
}

bool black(const Image& image) {
    size_t bright = 0, count = 0;
    for (int y = 0; y < image.height; y += std::max(1, image.height / 64)) {
        for (int x = 0; x < image.width; x += std::max(1, image.width / 64)) {
            const BYTE* pixel = &image.pixels[(static_cast<size_t>(y) * image.width + x) * 4];
            bright += std::max({pixel[0], pixel[1], pixel[2]}) > 8; ++count;
        }
    }
    return bright < std::max<size_t>(3, count / 1000);
}

Image printClient(HWND window, const RECT& rect) {
    Image image; image.width = rect.right; image.height = rect.bottom;
    HDC dc = CreateCompatibleDC(nullptr); require(dc != nullptr, "capture_unavailable");
    BITMAPINFO info{}; info.bmiHeader.biSize = sizeof(BITMAPINFOHEADER);
    info.bmiHeader.biWidth = image.width; info.bmiHeader.biHeight = -image.height;
    info.bmiHeader.biPlanes = 1; info.bmiHeader.biBitCount = 32; info.bmiHeader.biCompression = BI_RGB;
    void* pixels = nullptr; HBITMAP bitmap = CreateDIBSection(dc, &info, DIB_RGB_COLORS, &pixels, nullptr, 0);
    if (!bitmap) { DeleteDC(dc); throw Failure{"capture_unavailable"}; }
    HGDIOBJ previous = SelectObject(dc, bitmap);
    const size_t size = static_cast<size_t>(image.width) * image.height * 4;
    ZeroMemory(pixels, size);
    const BOOL success = PrintWindow(window, dc, PW_CLIENTONLY | 0x00000002 /* PW_RENDERFULLCONTENT */);
    if (success) image.pixels.assign(static_cast<BYTE*>(pixels), static_cast<BYTE*>(pixels) + size);
    SelectObject(dc, previous); DeleteObject(bitmap); DeleteDC(dc);
    require(success != FALSE, "capture_unavailable"); return image;
}

class WindowCapture {
    com_ptr<ID3D11Device> device;
    com_ptr<ID3D11DeviceContext> context;
    winrt::Windows::Graphics::DirectX::Direct3D11::IDirect3DDevice bridge{nullptr};
    GraphicsCaptureItem item{nullptr};
    Direct3D11CaptureFramePool pool{nullptr};
    GraphicsCaptureSession session{nullptr};
    SizeInt32 poolSize{};
public:
    ~WindowCapture() { try { if (session) session.Close(); if (pool) pool.Close(); } catch (...) {} }
    void start(HWND window) {
        require(GraphicsCaptureSession::IsSupported(), "capture_unavailable");
        check(D3D11CreateDevice(nullptr, D3D_DRIVER_TYPE_HARDWARE, nullptr, D3D11_CREATE_DEVICE_BGRA_SUPPORT,
            nullptr, 0, D3D11_SDK_VERSION, device.put(), nullptr, context.put()));
        com_ptr<IDXGIDevice> dxgi = device.as<IDXGIDevice>();
        com_ptr<IInspectable> inspectable;
        check(CreateDirect3D11DeviceFromDXGIDevice(dxgi.get(), inspectable.put()));
        bridge = inspectable.as<winrt::Windows::Graphics::DirectX::Direct3D11::IDirect3DDevice>();
        auto interop = get_activation_factory<GraphicsCaptureItem, IGraphicsCaptureItemInterop>();
        check(interop->CreateForWindow(window, guid_of<GraphicsCaptureItem>(), put_abi(item)));
        poolSize = item.Size();
        pool = Direct3D11CaptureFramePool::CreateFreeThreaded(bridge, DirectXPixelFormat::B8G8R8A8UIntNormalized, 2, poolSize);
        session = pool.CreateCaptureSession(item);
        if (auto cursor = session.try_as<IGraphicsCaptureSession2>()) cursor.IsCursorCaptureEnabled(false);
        if (auto throttle = session.try_as<IGraphicsCaptureSession5>()) throttle.MinUpdateInterval(std::chrono::milliseconds(125));
        session.StartCapture();
    }
    Image capture(HWND window, const RECT& client) {
        if (!session) start(window);
        Direct3D11CaptureFrame frame{nullptr};
        const auto deadline = Clock::now() + std::chrono::milliseconds(800);
        do {
            auto next = pool.TryGetNextFrame();
            if (next) { if (frame) frame.Close(); frame = next; }
            else if (frame) break;
            else Sleep(3);
        } while (Clock::now() < deadline);
        require(static_cast<bool>(frame), "capture_unavailable");
        auto size = frame.ContentSize();
        if (size.Width != poolSize.Width || size.Height != poolSize.Height) {
            frame.Close(); poolSize = size;
            pool.Recreate(bridge, DirectXPixelFormat::B8G8R8A8UIntNormalized, 2, poolSize);
            throw Failure{"capture_resized"};
        }
        RECT bounds{}, whole{}; GetWindowRect(window, &whole);
        if (FAILED(DwmGetWindowAttribute(window, DWMWA_EXTENDED_FRAME_BOUNDS, &bounds, sizeof(bounds)))) bounds = whole;
        if (bounds.right - bounds.left != size.Width || bounds.bottom - bounds.top != size.Height) bounds = whole;
        require(bounds.right - bounds.left == size.Width && bounds.bottom - bounds.top == size.Height, "capture_unavailable");
        POINT origin{}; require(ClientToScreen(window, &origin) != FALSE, "capture_unavailable");
        const int left = origin.x - bounds.left, top = origin.y - bounds.top;
        require(left >= 0 && top >= 0 && left + client.right <= size.Width && top + client.bottom <= size.Height, "capture_unavailable");
        auto access = frame.Surface().as<::Windows::Graphics::DirectX::Direct3D11::IDirect3DDxgiInterfaceAccess>();
        com_ptr<ID3D11Texture2D> texture; check(access->GetInterface(__uuidof(ID3D11Texture2D), texture.put_void()));
        D3D11_TEXTURE2D_DESC description{}; texture->GetDesc(&description);
        description.Width = client.right; description.Height = client.bottom; description.MipLevels = 1; description.ArraySize = 1;
        description.Usage = D3D11_USAGE_STAGING; description.BindFlags = 0; description.CPUAccessFlags = D3D11_CPU_ACCESS_READ; description.MiscFlags = 0;
        com_ptr<ID3D11Texture2D> staging; check(device->CreateTexture2D(&description, nullptr, staging.put()));
        D3D11_BOX crop{static_cast<UINT>(left), static_cast<UINT>(top), 0,
            static_cast<UINT>(left + client.right), static_cast<UINT>(top + client.bottom), 1};
        context->CopySubresourceRegion(staging.get(), 0, 0, 0, 0, texture.get(), 0, &crop);
        D3D11_MAPPED_SUBRESOURCE mapped{}; HRESULT mappedResult;
        const auto mapDeadline = Clock::now() + std::chrono::milliseconds(500);
        do { mappedResult = context->Map(staging.get(), 0, D3D11_MAP_READ, D3D11_MAP_FLAG_DO_NOT_WAIT, &mapped);
            if (mappedResult != DXGI_ERROR_WAS_STILL_DRAWING) break; Sleep(2);
        } while (Clock::now() < mapDeadline);
        check(mappedResult);
        Image image; image.width = client.right; image.height = client.bottom;
        image.pixels.resize(static_cast<size_t>(image.width) * image.height * 4);
        for (int y = 0; y < image.height; ++y) memcpy(&image.pixels[static_cast<size_t>(y) * image.width * 4],
            static_cast<const BYTE*>(mapped.pData) + static_cast<size_t>(y) * mapped.RowPitch, static_cast<size_t>(image.width) * 4);
        context->Unmap(staging.get(), 0); frame.Close(); return image;
    }
};

void jpeg(const Image& image, const std::wstring& file, int& width, int& height) {
    com_ptr<IWICImagingFactory> factory; check(CoCreateInstance(CLSID_WICImagingFactory, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(factory.put())));
    com_ptr<IWICBitmap> bitmap; check(factory->CreateBitmapFromMemory(image.width, image.height, GUID_WICPixelFormat32bppBGRA,
        image.width * 4, static_cast<UINT>(image.pixels.size()), const_cast<BYTE*>(image.pixels.data()), bitmap.put()));
    const double scale = std::min(1.0, 1280.0 / std::max(image.width, image.height));
    width = std::max(1, static_cast<int>(std::round(image.width * scale))); height = std::max(1, static_cast<int>(std::round(image.height * scale)));
    com_ptr<IWICBitmapScaler> scaler; check(factory->CreateBitmapScaler(scaler.put()));
    check(scaler->Initialize(bitmap.get(), width, height, WICBitmapInterpolationModeFant));
    com_ptr<IWICStream> stream; check(factory->CreateStream(stream.put())); check(stream->InitializeFromFilename(file.c_str(), GENERIC_WRITE));
    com_ptr<IWICBitmapEncoder> encoder; check(factory->CreateEncoder(GUID_ContainerFormatJpeg, nullptr, encoder.put()));
    check(encoder->Initialize(stream.get(), WICBitmapEncoderNoCache));
    com_ptr<IWICBitmapFrameEncode> frame; com_ptr<IPropertyBag2> properties;
    check(encoder->CreateNewFrame(frame.put(), properties.put()));
    PROPBAG2 property{}; property.pstrName = const_cast<wchar_t*>(L"ImageQuality");
    VARIANT quality{}; quality.vt = VT_R4; quality.fltVal = 0.76f; check(properties->Write(1, &property, &quality));
    check(frame->Initialize(properties.get())); check(frame->SetSize(width, height));
    WICPixelFormatGUID format = GUID_WICPixelFormat24bppBGR; check(frame->SetPixelFormat(&format));
    check(frame->WriteSource(scaler.get(), nullptr)); check(frame->Commit()); check(encoder->Commit());
}

bool number(const std::string& token, double& result) {
    if (token.empty() || token.size() > 32) return false;
    char* end = nullptr; result = strtod(token.c_str(), &end); return *end == 0 && std::isfinite(result);
}
std::vector<std::string> tokens(const std::string& line) {
    std::vector<std::string> result; std::istringstream stream(line); std::string token;
    while (std::getline(stream, token, '\t')) result.push_back(token); return result;
}
void post(HWND window, UINT message, WPARAM parameter, LPARAM data) {
    require(PostMessageW(window, message, parameter, data) != FALSE, "input_unavailable");
}
void input(HWND window, const RECT& rect, const std::vector<std::string>& parts) {
    if (parts[1] == "click" && parts.size() == 4) {
        double x, y; require(number(parts[2], x) && number(parts[3], y) && x >= 0 && x <= 1 && y >= 0 && y <= 1, "invalid_command");
        const LPARAM point = MAKELPARAM(static_cast<int>(x * (rect.right - 1)), static_cast<int>(y * (rect.bottom - 1)));
        post(window, WM_MOUSEMOVE, 0, point); post(window, WM_LBUTTONDOWN, MK_LBUTTON, point); post(window, WM_LBUTTONUP, 0, point);
    } else if (parts[1] == "scroll" && parts.size() == 3) {
        double delta; require(number(parts[2], delta) && delta >= -720 && delta <= 720 && delta == std::floor(delta), "invalid_command");
        POINT point{rect.right / 2, rect.bottom / 2}; require(ClientToScreen(window, &point) != FALSE, "input_unavailable");
        post(window, WM_MOUSEWHEEL, MAKEWPARAM(0, static_cast<SHORT>(-delta)), MAKELPARAM(point.x, point.y));
    } else if (parts[1] == "key" && parts.size() == 3) {
        const std::vector<std::pair<std::string, WORD>> keys{{"Enter",VK_RETURN},{"Backspace",VK_BACK},{"Tab",VK_TAB},{"Escape",VK_ESCAPE},
            {"ArrowLeft",VK_LEFT},{"ArrowRight",VK_RIGHT},{"ArrowUp",VK_UP},{"ArrowDown",VK_DOWN}};
        const auto key = std::find_if(keys.begin(), keys.end(), [&](const auto& entry) { return entry.first == parts[2]; });
        require(key != keys.end(), "invalid_command");
        const LPARAM scan = static_cast<LPARAM>(MapVirtualKeyW(key->second, MAPVK_VK_TO_VSC)) << 16;
        post(window, WM_KEYDOWN, key->second, scan | 1); post(window, WM_KEYUP, key->second, scan | 0xC0000001);
    } else if (parts[1] == "text" && parts.size() == 3) {
        require(!parts[2].empty() && parts[2].size() <= 1024 && parts[2].size() % 4 == 0, "invalid_command");
        for (size_t offset = 0; offset < parts[2].size(); offset += 4) {
            unsigned value = 0;
            for (size_t index = offset; index < offset + 4; ++index) {
                const char digit = parts[2][index]; require((digit >= '0' && digit <= '9') || (digit >= 'a' && digit <= 'f'), "invalid_command");
                value = value * 16 + (digit <= '9' ? digit - '0' : digit - 'a' + 10);
            }
            require(value >= 32 && value != 127, "invalid_command"); post(window, WM_CHAR, value, 1);
        }
    } else throw Failure{"invalid_command"};
}

int wmain(int argc, wchar_t** argv) {
    try {
        require(argc == 2 || (argc == 3 && wcscmp(argv[2], L"--existing-only") == 0), "invalid_arguments");
        init_apartment(apartment_type::multi_threaded); SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        const auto executable = firefoxPath(); HWND window = attach(executable, argc == 3);
        DWORD ownerPid = 0; GetWindowThreadProcessId(window, &ownerPid);
        auto rect = clientRect(window, executable, ownerPid);
        std::cout << "{\"type\":\"ready\",\"width\":" << rect.right << ",\"height\":" << rect.bottom << "}" << std::endl;
        WindowCapture capture; bool graphics = false; unsigned sequence = 0; auto lastFrame = Clock::time_point::min();
        std::string line; unsigned id = 0;
        for (;;) {
            line.clear(); char character;
            while (std::cin.get(character) && character != '\n') { require(line.size() < 4096, "invalid_command"); if (character != '\r') line += character; }
            if (line.empty() && !std::cin) break;
            try {
                const auto parts = tokens(line); double parsed;
                require(parts.size() >= 2 && number(parts[0], parsed) && parsed >= 1 && parsed <= 2147483647 && parsed == std::floor(parsed), "invalid_command");
                id = static_cast<unsigned>(parsed);
                if (parts[1] == "quit" && parts.size() == 2) break;
                rect = clientRect(window, executable, ownerPid);
                if (parts[1] == "frame" && parts.size() == 2) {
                    require(lastFrame == Clock::time_point::min() || Clock::now() - lastFrame >= std::chrono::milliseconds(125), "rate_limited");
                    lastFrame = Clock::now(); Image image;
                    if (!graphics) { try { image = printClient(window, rect); graphics = black(image); } catch (const Failure&) { graphics = true; } }
                    if (graphics) image = capture.capture(window, rect);
                    require(!black(image), "capture_black");
                    int width, height; jpeg(image, argv[1], width, height); ++sequence;
                    std::cout << "{\"type\":\"frame\",\"id\":" << id << ",\"width\":" << width << ",\"height\":" << height
                        << ",\"sequence\":" << sequence << ",\"method\":\"" << (graphics ? "wgc" : "printwindow") << "\"}" << std::endl;
                } else if (parts[1] == "status" && parts.size() == 2) {
                    std::cout << "{\"type\":\"status\",\"id\":" << id << "}" << std::endl;
                } else { input(window, rect, parts); std::cout << "{\"type\":\"ok\",\"id\":" << id << "}" << std::endl; }
            } catch (const Failure& failure) {
                std::cout << "{\"type\":\"error\",\"id\":" << id << ",\"code\":\"" << failure.code << "\"}" << std::endl;
            } catch (...) {
                std::cout << "{\"type\":\"error\",\"id\":" << id << ",\"code\":\"capture_unavailable\"}" << std::endl;
            }
            if (!std::cin) break;
        }
        return 0;
    } catch (const Failure& failure) {
        std::cout << "{\"type\":\"error\",\"code\":\"" << failure.code << "\"}" << std::endl;
    } catch (...) { std::cout << "{\"type\":\"error\",\"code\":\"capture_unavailable\"}" << std::endl; }
    return 1;
}
