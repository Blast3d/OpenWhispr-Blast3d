#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <d3d11.h>
#include <dxgi.h>
#include <wrl/client.h>
#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstdint>
#include <cwchar>
#include <stdexcept>
#include <string>
#include <vector>
#include "openvr.h"

using Microsoft::WRL::ComPtr;
using Clock = std::chrono::steady_clock;
constexpr int kFramesPerSecond = 24;
constexpr unsigned kOutputWidth = 1600;

class CaptureError : public std::runtime_error {
 public:
  CaptureError(const char* code, const char* message) : std::runtime_error(message), code(code) {}
  const char* code;
};

static void check(HRESULT value, const char* code, const char* message) {
  if (FAILED(value)) throw CaptureError(code, message);
}

class Handle {
 public:
  Handle() = default;
  explicit Handle(HANDLE value) : value_(value) {}
  ~Handle() { reset(); }
  Handle(const Handle&) = delete;
  Handle& operator=(const Handle&) = delete;
  HANDLE get() const { return value_; }
  void reset(HANDLE value = nullptr) {
    if (value_ && value_ != INVALID_HANDLE_VALUE) CloseHandle(value_);
    value_ = value;
  }
 private:
  HANDLE value_ = nullptr;
};

static std::wstring quoteArgument(const std::wstring& value) {
  std::wstring result = L"\"";
  size_t slashes = 0;
  for (wchar_t character : value) {
    if (character == L'\\') { ++slashes; continue; }
    if (character == L'\"') result.append(slashes * 2 + 1, L'\\');
    else result.append(slashes, L'\\');
    slashes = 0;
    result.push_back(character);
  }
  result.append(slashes * 2, L'\\');
  result.push_back(L'\"');
  return result;
}

class StopInput {
 public:
  bool requested() {
    if (stopped_) return true;
    HANDLE input = GetStdHandle(STD_INPUT_HANDLE);
    if (!input || input == INVALID_HANDLE_VALUE) return requestStop();
    DWORD mode = 0;
    if (GetConsoleMode(input, &mode)) {
      DWORD available = 0;
      if (!GetNumberOfConsoleInputEvents(input, &available)) return requestStop();
      while (available--) {
        INPUT_RECORD record{}; DWORD count = 0;
        if (!ReadConsoleInputW(input, &record, 1, &count)) return requestStop();
        if (count && record.EventType == KEY_EVENT && record.Event.KeyEvent.bKeyDown) {
          const wchar_t key = record.Event.KeyEvent.uChar.UnicodeChar;
          if (key == 26) return requestStop();
          if (key && key < 128) consume(static_cast<char>(key));
        }
      }
      return stopped_;
    }
    const DWORD type = GetFileType(input);
    DWORD available = 0;
    if (type == FILE_TYPE_PIPE && !PeekNamedPipe(input, nullptr, 0, nullptr, &available, nullptr)) {
      const DWORD error = GetLastError();
      if (error == ERROR_BROKEN_PIPE || error == ERROR_PIPE_NOT_CONNECTED) return requestStop();
      throw CaptureError("stdin_failed", "The recorder control pipe could not be read.");
    }
    if (type == FILE_TYPE_PIPE && !available) return false;
    char data[512]; DWORD count = 0;
    const DWORD wanted = type == FILE_TYPE_PIPE ? std::min<DWORD>(available, sizeof(data)) : sizeof(data);
    if (!ReadFile(input, data, wanted, &count, nullptr) || !count) return requestStop();
    for (DWORD index = 0; index < count; ++index) consume(data[index]);
    return stopped_;
  }
  double secondsSince(Clock::time_point start) const { return std::chrono::duration<double>(stoppedAt_ - start).count(); }
 private:
  bool requestStop() { if (!stopped_) stoppedAt_ = Clock::now(); stopped_ = true; return true; }
  void consume(char value) {
    if (value == '\n' || value == '\r') {
      if (line_ == "stop") requestStop();
      line_.clear();
    } else if (line_.size() < 1024) line_.push_back(value);
  }
  bool stopped_ = false;
  Clock::time_point stoppedAt_{};
  std::string line_;
};

class OpenVR {
 public:
  OpenVR() {
    module_ = LoadLibraryW(L"C:\\Program Files (x86)\\Steam\\steamapps\\common\\SteamVR\\bin\\win64\\openvr_api.dll");
    if (!module_) throw CaptureError("openvr_missing", "The installed SteamVR OpenVR library was not found.");
    init_ = reinterpret_cast<Init>(GetProcAddress(module_, "VR_InitInternal"));
    get_ = reinterpret_cast<GetInterface>(GetProcAddress(module_, "VR_GetGenericInterface"));
    shutdown_ = reinterpret_cast<Shutdown>(GetProcAddress(module_, "VR_ShutdownInternal"));
    if (!init_ || !get_ || !shutdown_) {
      FreeLibrary(module_); module_ = nullptr;
      throw CaptureError("openvr_api_missing", "The installed OpenVR library has no supported entry points.");
    }
    vr::EVRInitError error = vr::VRInitError_None;
    init_(&error, vr::VRApplication_Background);
    if (error != vr::VRInitError_None) {
      FreeLibrary(module_); module_ = nullptr;
      throw CaptureError("openvr_unavailable", "The running SteamVR session could not be opened for recording.");
    }
    initialized_ = true;
  }
  ~OpenVR() { if (initialized_) shutdown_(); if (module_) FreeLibrary(module_); }
  template<class T> T* getInterface(const char* version) {
    vr::EVRInitError error = vr::VRInitError_None;
    T* result = static_cast<T*>(get_(version, &error));
    if (!result || error != vr::VRInitError_None)
      throw CaptureError("openvr_interface_unavailable", "The required installed OpenVR interface is unavailable.");
    return result;
  }
 private:
  using Init = uint32_t(__cdecl*)(vr::EVRInitError*, vr::EVRApplicationType);
  using GetInterface = void*(__cdecl*)(const char*, vr::EVRInitError*);
  using Shutdown = void(__cdecl*)();
  HMODULE module_ = nullptr;
  Init init_ = nullptr;
  GetInterface get_ = nullptr;
  Shutdown shutdown_ = nullptr;
  bool initialized_ = false;
};

class Mirror {
 public:
  Mirror(vr::IVRCompositor* compositor, ID3D11Device* device) : compositor_(compositor) {
    const auto error = compositor_->GetMirrorTextureD3D11(vr::Eye_Left, device, reinterpret_cast<void**>(&view_));
    if (error != vr::VRCompositorError_None || !view_)
      throw CaptureError("mirror_unavailable", "The headset's left-eye compositor view is unavailable.");
  }
  ~Mirror() { if (view_) compositor_->ReleaseMirrorTextureD3D11(view_); }
  ID3D11ShaderResourceView* get() const { return view_; }
 private:
  vr::IVRCompositor* compositor_;
  ID3D11ShaderResourceView* view_ = nullptr;
};

class Encoder {
 public:
  Encoder(const std::wstring& binary, const std::wstring& output, const std::wstring& log, unsigned width, unsigned height) {
    SECURITY_ATTRIBUTES inherited{sizeof(SECURITY_ATTRIBUTES), nullptr, TRUE};
    const std::wstring pipeName = L"\\\\.\\pipe\\openwhispr-vr-video-" + std::to_wstring(GetCurrentProcessId()) + L"-" + std::to_wstring(GetTickCount64());
    pipe_.reset(CreateNamedPipeW(pipeName.c_str(), PIPE_ACCESS_OUTBOUND | FILE_FLAG_OVERLAPPED | FILE_FLAG_FIRST_PIPE_INSTANCE,
      PIPE_TYPE_BYTE | PIPE_READMODE_BYTE | PIPE_WAIT | PIPE_REJECT_REMOTE_CLIENTS, 1, 1024 * 1024, 0, 5000, nullptr));
    if (pipe_.get() == INVALID_HANDLE_VALUE) throw CaptureError("encoder_pipe_failed", "The video encoder pipe could not be created.");
    Handle read(CreateFileW(pipeName.c_str(), GENERIC_READ, 0, &inherited, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr));
    if (read.get() == INVALID_HANDLE_VALUE) throw CaptureError("encoder_pipe_failed", "The video encoder pipe could not be opened.");
    if (!ConnectNamedPipe(pipe_.get(), nullptr) && GetLastError() != ERROR_PIPE_CONNECTED)
      throw CaptureError("encoder_pipe_failed", "The video encoder pipe could not be connected.");
    Handle logFile(CreateFileW(log.c_str(), GENERIC_WRITE, FILE_SHARE_READ, &inherited, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr));
    if (logFile.get() == INVALID_HANDLE_VALUE) throw CaptureError("encoder_log_failed", "The video encoder log could not be opened.");
    job_.reset(CreateJobObjectW(nullptr, nullptr));
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits{}; limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    if (!job_.get() || !SetInformationJobObject(job_.get(), JobObjectExtendedLimitInformation, &limits, sizeof(limits)))
      throw CaptureError("encoder_job_failed", "The video encoder could not be bounded to the recorder lifetime.");
    std::vector<std::wstring> arguments{binary, L"-hide_banner", L"-loglevel", L"warning", L"-f", L"rawvideo", L"-pixel_format", L"rgba",
      L"-video_size", std::to_wstring(width) + L"x" + std::to_wstring(height), L"-framerate", std::to_wstring(kFramesPerSecond), L"-i", L"pipe:0",
      L"-an", L"-c:v", L"libx264", L"-preset", L"veryfast", L"-crf", L"20", L"-pix_fmt", L"yuv420p", L"-movflags", L"+faststart", L"-y", output};
    std::wstring command;
    for (const auto& argument : arguments) { if (!command.empty()) command.push_back(L' '); command += quoteArgument(argument); }
    STARTUPINFOW startup{}; startup.cb = sizeof(startup); startup.dwFlags = STARTF_USESTDHANDLES;
    startup.hStdInput = read.get(); startup.hStdOutput = startup.hStdError = logFile.get();
    PROCESS_INFORMATION information{};
    if (!CreateProcessW(binary.c_str(), command.data(), nullptr, nullptr, TRUE, CREATE_NO_WINDOW | CREATE_SUSPENDED, nullptr, nullptr, &startup, &information))
      throw CaptureError("encoder_launch_failed", "FFmpeg could not be started for headset recording.");
    process_.reset(information.hProcess); Handle thread(information.hThread);
    if (!AssignProcessToJobObject(job_.get(), process_.get())) {
      TerminateProcess(process_.get(), 1); WaitForSingleObject(process_.get(), 5000);
      throw CaptureError("encoder_job_failed", "The video encoder could not be bounded to the recorder lifetime.");
    }
    if (ResumeThread(thread.get()) == static_cast<DWORD>(-1)) throw CaptureError("encoder_launch_failed", "The video encoder could not be resumed.");
    event_.reset(CreateEventW(nullptr, TRUE, FALSE, nullptr));
    if (!event_.get()) throw CaptureError("encoder_pipe_failed", "The video encoder event could not be created.");
  }
  ~Encoder() { pipe_.reset(); job_.reset(); if (process_.get()) WaitForSingleObject(process_.get(), 5000); }
  void write(const std::vector<unsigned char>& frame, StopInput& stop) {
    size_t offset = 0; const auto deadline = Clock::now() + std::chrono::seconds(5);
    while (offset < frame.size()) {
      ResetEvent(event_.get()); OVERLAPPED pending{}; pending.hEvent = event_.get(); DWORD written = 0;
      const DWORD chunk = static_cast<DWORD>(std::min<size_t>(frame.size() - offset, 1024 * 1024));
      if (!WriteFile(pipe_.get(), frame.data() + offset, chunk, &written, &pending)) {
        if (GetLastError() != ERROR_IO_PENDING) throw CaptureError("encoder_pipe_closed", "The video encoder stopped accepting frames.");
        try {
          while (WaitForSingleObject(event_.get(), 10) == WAIT_TIMEOUT) {
            stop.requested();
            if (Clock::now() >= deadline || WaitForSingleObject(process_.get(), 0) == WAIT_OBJECT_0)
              throw CaptureError("encoder_write_timeout", "The video encoder stopped responding.");
          }
        } catch (...) {
          CancelIoEx(pipe_.get(), &pending); WaitForSingleObject(event_.get(), 1000); throw;
        }
        if (!GetOverlappedResult(pipe_.get(), &pending, &written, FALSE)) throw CaptureError("encoder_pipe_closed", "The video encoder stopped accepting frames.");
      }
      if (!written) throw CaptureError("encoder_pipe_closed", "The video encoder stopped accepting frames.");
      offset += written;
    }
  }
  void finish() {
    pipe_.reset();
    if (WaitForSingleObject(process_.get(), 10000) != WAIT_OBJECT_0) throw CaptureError("encoder_finish_timeout", "FFmpeg did not finish the headset video in time.");
    DWORD result = 1;
    if (!GetExitCodeProcess(process_.get(), &result) || result) throw CaptureError("encoder_failed", "FFmpeg could not finalize the headset video.");
  }
 private:
  Handle pipe_, job_, process_, event_;
};

static uint64_t unixMilliseconds() {
  return static_cast<uint64_t>(std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::system_clock::now().time_since_epoch()).count());
}

static void record(const std::wstring& ffmpeg, const std::wstring& output, const std::wstring& log, unsigned seconds) {
  OpenVR api;
  auto system = api.getInterface<vr::IVRSystem>(vr::IVRSystem_Version);
  auto compositor = api.getInterface<vr::IVRCompositor>(vr::IVRCompositor_Version);
  int32_t adapterIndex = -1; system->GetDXGIOutputInfo(&adapterIndex);
  ComPtr<IDXGIFactory1> factory; check(CreateDXGIFactory1(IID_PPV_ARGS(&factory)), "graphics_failed", "The headset graphics adapter could not be opened.");
  ComPtr<IDXGIAdapter1> adapter;
  check(factory->EnumAdapters1(adapterIndex < 0 ? 0 : UINT(adapterIndex), &adapter), "graphics_failed", "The headset graphics adapter could not be opened.");
  ComPtr<ID3D11Device> device; ComPtr<ID3D11DeviceContext> context; D3D_FEATURE_LEVEL level;
  check(D3D11CreateDevice(adapter.Get(), D3D_DRIVER_TYPE_UNKNOWN, nullptr, 0, nullptr, 0, D3D11_SDK_VERSION, &device, &level, &context),
    "graphics_failed", "The headset capture graphics device could not be created.");
  Mirror mirror(compositor, device.Get());
  ComPtr<ID3D11Resource> resource; mirror.get()->GetResource(&resource); ComPtr<ID3D11Texture2D> texture;
  check(resource.As(&texture), "mirror_format_unsupported", "The headset mirror is not a supported texture.");
  D3D11_TEXTURE2D_DESC description{}; texture->GetDesc(&description);
  const bool rgba = description.Format == DXGI_FORMAT_R8G8B8A8_UNORM || description.Format == DXGI_FORMAT_R8G8B8A8_UNORM_SRGB || description.Format == DXGI_FORMAT_R8G8B8A8_TYPELESS;
  const bool bgra = description.Format == DXGI_FORMAT_B8G8R8A8_UNORM || description.Format == DXGI_FORMAT_B8G8R8A8_UNORM_SRGB || description.Format == DXGI_FORMAT_B8G8R8A8_TYPELESS;
  if ((!rgba && !bgra) || description.SampleDesc.Count != 1 || !description.Width || !description.Height || description.Width > 16384 || description.Height > 16384)
    throw CaptureError("mirror_format_unsupported", "The headset mirror has an unsupported size or pixel format.");
  const unsigned height = static_cast<unsigned>(std::round(double(description.Height) * kOutputWidth / description.Width) / 2) * 2;
  if (height < 2 || height > 4096) throw CaptureError("mirror_format_unsupported", "The headset mirror has an unsupported aspect ratio.");
  D3D11_TEXTURE2D_DESC stagingDescription = description;
  stagingDescription.Usage = D3D11_USAGE_STAGING; stagingDescription.BindFlags = 0;
  stagingDescription.CPUAccessFlags = D3D11_CPU_ACCESS_READ; stagingDescription.MiscFlags = 0;
  ComPtr<ID3D11Texture2D> staging;
  check(device->CreateTexture2D(&stagingDescription, nullptr, &staging), "readback_failed", "The headset frame buffer could not be created.");
  StopInput stop;
  std::vector<unsigned char> pixels(size_t(kOutputWidth) * height * 4);
  const auto capture = [&]() {
    context->CopyResource(staging.Get(), texture.Get()); context->Flush();
    D3D11_MAPPED_SUBRESOURCE mapped{}; const auto deadline = Clock::now() + std::chrono::seconds(3);
    HRESULT status;
    while ((status = context->Map(staging.Get(), 0, D3D11_MAP_READ, D3D11_MAP_FLAG_DO_NOT_WAIT, &mapped)) == DXGI_ERROR_WAS_STILL_DRAWING) {
      if (stop.requested()) return false;
      if (Clock::now() >= deadline) throw CaptureError("readback_timeout", "The headset frame could not be read in time.");
      Sleep(1);
    }
    check(status, "readback_failed", "The headset frame could not be read.");
    for (unsigned y = 0; y < height; ++y) {
      const auto sourceRow = static_cast<const unsigned char*>(mapped.pData) + size_t(uint64_t(y) * description.Height / height) * mapped.RowPitch;
      auto destination = pixels.data() + size_t(y) * kOutputWidth * 4;
      for (unsigned x = 0; x < kOutputWidth; ++x) {
        const auto source = sourceRow + size_t(uint64_t(x) * description.Width / kOutputWidth) * 4;
        destination[x * 4] = source[bgra ? 2 : 0]; destination[x * 4 + 1] = source[1];
        destination[x * 4 + 2] = source[bgra ? 0 : 2]; destination[x * 4 + 3] = 255;
      }
    }
    context->Unmap(staging.Get(), 0); return true;
  };
  Encoder encoder(ffmpeg, output, log, kOutputWidth, height);
  if (!capture()) throw CaptureError("stopped_before_start", "Headset recording stopped before a frame was available.");
  const auto started = Clock::now(); const auto startedAt = unixMilliseconds();
  std::printf("{\"type\":\"started\",\"startedAtMs\":%llu,\"width\":%u,\"height\":%u,\"fps\":%d}\n",
    static_cast<unsigned long long>(startedAt), kOutputWidth, height, kFramesPerSecond);
  const uint64_t maximumFrames = uint64_t(seconds) * kFramesPerSecond;
  uint64_t frames = 0, captures = 1, duplicates = 0;
  auto elapsed = [&]() { return std::chrono::duration<double>(Clock::now() - started).count(); };
  double stoppedAt = double(seconds);
  for (;;) {
    const double now = elapsed();
    if (stop.requested()) { stoppedAt = std::clamp(stop.secondsSince(started), 0., double(seconds)); break; }
    if (now >= seconds) { stoppedAt = double(seconds); break; }
    const uint64_t due = std::min(maximumFrames, static_cast<uint64_t>(now * kFramesPerSecond) + 1);
    if (frames < due) {
      while (frames + 1 < due && !stop.requested()) { encoder.write(pixels, stop); ++frames; ++duplicates; }
      if (stop.requested()) { stoppedAt = std::clamp(stop.secondsSince(started), 0., double(seconds)); break; }
      if (frames) { if (!capture()) { stoppedAt = std::clamp(stop.secondsSince(started), 0., double(seconds)); break; } ++captures; }
      encoder.write(pixels, stop); ++frames;
    } else Sleep(2);
  }
  const uint64_t targetFrames = std::min(maximumFrames, std::max<uint64_t>(1, static_cast<uint64_t>(std::ceil(stoppedAt * kFramesPerSecond))));
  while (frames < targetFrames) { encoder.write(pixels, stop); ++frames; ++duplicates; }
  encoder.finish();
  const uint64_t duration = (frames * 1000 + kFramesPerSecond / 2) / kFramesPerSecond;
  std::printf("{\"type\":\"complete\",\"frames\":%llu,\"durationMs\":%llu,\"capturedFrames\":%llu,\"duplicatedFrames\":%llu}\n",
    static_cast<unsigned long long>(frames), static_cast<unsigned long long>(duration),
    static_cast<unsigned long long>(captures), static_cast<unsigned long long>(duplicates));
}

int wmain(int argc, wchar_t** argv) {
  setvbuf(stdout, nullptr, _IONBF, 0);
  try {
    if (argc != 5) throw CaptureError("invalid_arguments", "Usage: headset-video.exe FFMPEG_EXE VIDEO_TEMP_MP4 ENCODER_LOG MAX_SECONDS");
    const std::wstring maximum = argv[4];
    if (maximum.empty() || maximum.size() > 4 || maximum.find_first_not_of(L"0123456789") != std::wstring::npos)
      throw CaptureError("invalid_duration", "Recording duration must be an integer between 1 and 1800 seconds.");
    const unsigned seconds = static_cast<unsigned>(std::wcstoul(maximum.c_str(), nullptr, 10));
    if (seconds < 1 || seconds > 1800) throw CaptureError("invalid_duration", "Recording duration must be an integer between 1 and 1800 seconds.");
    if (!*argv[1] || !*argv[2] || !*argv[3]) throw CaptureError("invalid_arguments", "Recorder paths must not be empty.");
    record(argv[1], argv[2], argv[3], seconds); return 0;
  } catch (const CaptureError& error) {
    std::printf("{\"type\":\"error\",\"code\":\"%s\",\"message\":\"%s\"}\n", error.code, error.what());
  } catch (...) {
    std::puts("{\"type\":\"error\",\"code\":\"capture_failed\",\"message\":\"Headset recording could not be completed.\"}");
  }
  return 1;
}
