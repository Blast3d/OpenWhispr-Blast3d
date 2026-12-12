#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <tlhelp32.h>
#include <mmdeviceapi.h>
#include <audioclient.h>
#include <audioclientactivationparams.h>
#include <wrl.h>
#include <array>
#include <unordered_map>
#include <memory>
#include "spectrum.h"
using namespace Microsoft::WRL;
using Handle = std::unique_ptr<void, decltype(&CloseHandle)>;

class Activation final : public RuntimeClass<RuntimeClassFlags<ClassicCom>,
                                              IActivateAudioInterfaceCompletionHandler, FtmBase> {
public:
    Handle ready{CreateEventW(nullptr, FALSE, FALSE, nullptr), CloseHandle};
    STDMETHODIMP ActivateCompleted(IActivateAudioInterfaceAsyncOperation*) override {
        SetEvent(ready.get());
        return S_OK;
    }
};

DWORD findPlayer() {
    HANDLE snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
    if (snap == INVALID_HANDLE_VALUE) return 0;
    Handle holder(snap, CloseHandle);
    std::unordered_map<DWORD, DWORD> players;
    PROCESSENTRY32W p{};
    p.dwSize = sizeof(p);
    for (BOOL ok = Process32FirstW(snap, &p); ok; ok = Process32NextW(snap, &p))
        if (!_wcsicmp(p.szExeFile, L"Spotify.exe")) players[p.th32ProcessID] = p.th32ParentProcessID;
    DWORD pid = 0;
    for (auto [id, parent] : players) {
        if (players.count(parent)) continue;
        if (pid) return 0;
        pid = id;
    }
    return pid;
}

bool connected() {
    return PeekNamedPipe(GetStdHandle(STD_INPUT_HANDLE), nullptr, 0, nullptr, nullptr, nullptr) != 0;
}

void writeLevels(const std::array<uint8_t,32>& frame) {
    DWORD written;
    if (!WriteFile(GetStdHandle(STD_OUTPUT_HANDLE), frame.data(), 32, &written, nullptr) || written != 32)
        ExitProcess(0);
}

int capture(DWORD pid) {
    Handle player(OpenProcess(SYNCHRONIZE | PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid), CloseHandle);
    wchar_t path[MAX_PATH];
    DWORD size = MAX_PATH;
    if (!player || !QueryFullProcessImageNameW(player.get(), 0, path, &size)
        || !wcsrchr(path, L'\\') || _wcsicmp(wcsrchr(path, L'\\'), L"\\Spotify.exe")) return 1;
    AUDIOCLIENT_ACTIVATION_PARAMS params{};
    params.ActivationType = AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK;
    params.ProcessLoopbackParams.TargetProcessId = pid;
    params.ProcessLoopbackParams.ProcessLoopbackMode = PROCESS_LOOPBACK_MODE_INCLUDE_TARGET_PROCESS_TREE;
    PROPVARIANT arg{};
    arg.vt = VT_BLOB;
    arg.blob = {sizeof(params), reinterpret_cast<BYTE*>(&params)};
    auto handler = Make<Activation>();
    ComPtr<IActivateAudioInterfaceAsyncOperation> op;
    if (!handler || !handler->ready ||
        FAILED(ActivateAudioInterfaceAsync(VIRTUAL_AUDIO_DEVICE_PROCESS_LOOPBACK, __uuidof(IAudioClient),
                                           &arg, handler.Get(), &op)) ||
        WaitForSingleObject(handler->ready.get(), 5000) != WAIT_OBJECT_0) return 2;
    HRESULT result;
    ComPtr<IUnknown> raw;
    ComPtr<IAudioClient> client;
    if (FAILED(op->GetActivateResult(&result, &raw)) || FAILED(result) || !raw || FAILED(raw.As(&client))) return 3;
    WAVEFORMATEX fmt{WAVE_FORMAT_PCM, 2, 48000, 192000, 4, 16, 0};
    const DWORD flags = AUDCLNT_STREAMFLAGS_LOOPBACK | AUDCLNT_STREAMFLAGS_EVENTCALLBACK |
                        AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY;
    if (FAILED(client->Initialize(AUDCLNT_SHAREMODE_SHARED, flags, 200000, 0, &fmt, nullptr))) return 4;
    Handle ready(CreateEventW(nullptr, FALSE, FALSE, nullptr), CloseHandle);
    ComPtr<IAudioCaptureClient> stream;
    if (!ready || FAILED(client->SetEventHandle(ready.get())) ||
        FAILED(client->GetService(IID_PPV_ARGS(&stream))) || FAILED(client->Start())) return 5;
    Spectrum spectrum;
    std::array<int16_t,2048> mono{};
    HANDLE waits[] = {player.get(), ready.get()};
    while (connected()) {
        DWORD signal = WaitForMultipleObjects(2, waits, FALSE, 250);
        if (signal == WAIT_OBJECT_0) break;
        if (signal != WAIT_TIMEOUT && signal != WAIT_OBJECT_0 + 1) return 6;
        for (;;) {
            BYTE* bytes = nullptr;
            UINT32 count = 0;
            DWORD status = 0;
            HRESULT hr = stream->GetBuffer(&bytes, &count, &status, nullptr, nullptr);
            if (hr == AUDCLNT_S_BUFFER_EMPTY) break;
            if (FAILED(hr)) return 7;
            const auto pcm = reinterpret_cast<const int16_t*>(bytes);
            for (UINT32 i=0; i<count;) {
                auto n = std::min<UINT32>(count-i, static_cast<UINT32>(mono.size()));
                for (UINT32 j=0; j<n; ++j,++i)
                    mono[j] = (status & AUDCLNT_BUFFERFLAGS_SILENT) ? 0 :
                              static_cast<int16_t>((pcm[i*2]+pcm[i*2+1])/2);
                spectrum.push(mono.data(), n, writeLevels);
            }
            if (FAILED(stream->ReleaseBuffer(count))) return 8;
        }
    }
    client->Stop();
    return 0;
}

int main() {
    if (FAILED(CoInitializeEx(nullptr, COINIT_MULTITHREADED))) return 1;
    int code = 0;
    while (connected()) {
        DWORD pid = findPlayer();
        if (pid) { code = capture(pid); break; }
        Sleep(1800);
    }
    CoUninitialize();
    return code;
}