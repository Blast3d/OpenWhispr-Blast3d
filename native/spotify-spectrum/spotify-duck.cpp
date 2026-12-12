#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <mmdeviceapi.h>
#include <audiopolicy.h>
#include <wrl/client.h>
#include <string>
#include <unordered_map>
#include "ducking.h"

using Microsoft::WRL::ComPtr;

struct Session {
    ComPtr<ISimpleAudioVolume> volume;
    Ducking fade;
    bool read(float& level) { return SUCCEEDED(volume->GetMasterVolume(&level)); }
    bool write(float level) { return SUCCEEDED(volume->SetMasterVolume(level, nullptr)); }
};
using Sessions = std::unordered_map<std::wstring, Session>;

static bool spotify(DWORD pid) {
    DWORD owner, current;
    if (!pid || !ProcessIdToSessionId(pid, &owner) ||
        !ProcessIdToSessionId(GetCurrentProcessId(), &current) || owner != current) return false;
    HANDLE process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid);
    if (!process) return false;
    wchar_t path[1024];
    DWORD size = ARRAYSIZE(path);
    bool found = QueryFullProcessImageNameW(process, 0, path, &size) &&
        wcsrchr(path, L'\\') && !_wcsicmp(wcsrchr(path, L'\\'), L"\\Spotify.exe");
    CloseHandle(process);
    return found;
}

static void discover(IMMDeviceEnumerator* devices, Sessions& sessions) {
    // Spotify can be routed to an output other than the default voice device.
    ComPtr<IMMDeviceCollection> outputs;
    UINT count;
    if (FAILED(devices->EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE, &outputs)) ||
        FAILED(outputs->GetCount(&count))) return;
    for (UINT i = 0; i < count; ++i) {
        ComPtr<IMMDevice> device;
        ComPtr<IAudioSessionManager2> manager;
        ComPtr<IAudioSessionEnumerator> list;
        int n;
        if (FAILED(outputs->Item(i, &device)) ||
            FAILED(device->Activate(__uuidof(IAudioSessionManager2), CLSCTX_ALL, nullptr, &manager)) ||
            FAILED(manager->GetSessionEnumerator(&list)) || FAILED(list->GetCount(&n))) continue;
        for (int j = 0; j < n; ++j) {
            ComPtr<IAudioSessionControl> control;
            ComPtr<IAudioSessionControl2> details;
            ComPtr<ISimpleAudioVolume> volume;
            AudioSessionState state;
            DWORD pid;
            LPWSTR identifier = nullptr;
            // S_OK excludes cross-process sessions with an ambiguous owner.
            if (FAILED(list->GetSession(j, &control)) || FAILED(control->GetState(&state)) ||
                state != AudioSessionStateActive || FAILED(control.As(&details)) ||
                details->GetProcessId(&pid) != S_OK || !spotify(pid) ||
                FAILED(details->GetSessionInstanceIdentifier(&identifier)) || !identifier) continue;
            std::wstring key(identifier);
            CoTaskMemFree(identifier);
            float initial;
            BOOL muted;
            if (!sessions.count(key) && SUCCEEDED(control.As(&volume)) &&
                SUCCEEDED(volume->GetMute(&muted)) && !muted &&
                SUCCEEDED(volume->GetMasterVolume(&initial)) && initial > 0 && initial <= 1)
                sessions.emplace(key, Session{volume, Ducking(initial)});
        }
    }
}

static int listen() {
    HANDLE pipe = GetStdHandle(STD_INPUT_HANDLE);
    ComPtr<IMMDeviceEnumerator> devices;
    if (GetFileType(pipe) != FILE_TYPE_PIPE ||
        FAILED(CoCreateInstance(__uuidof(MMDeviceEnumerator), nullptr, CLSCTX_ALL,
                                IID_PPV_ARGS(&devices)))) return 1;
    Sessions sessions;
    bool speaking = false;
    ULONGLONG nextScan = 0;
    ULONGLONG releaseDeadline = 0;
    for (;;) {
        // Block when idle. When active, check for new commands and a broken
        // parent pipe between fade steps, even if Spotify has stopped playing.
        DWORD available, received;
        if (!PeekNamedPipe(pipe, nullptr, 0, nullptr, &available, nullptr)) break;
        if (available || (!speaking && sessions.empty())) {
            char commands[64];
            if (!ReadFile(pipe, commands, sizeof(commands), &received, nullptr) || !received) break;
            speaking = commands[received - 1] == '1';
            nextScan = 0;
            releaseDeadline = GetTickCount64() + 2000;
        }
        const auto now = GetTickCount64();
        if (speaking && now >= nextScan) {
            discover(devices.Get(), sessions);
            nextScan = now + 750;
        }
        bool settled = true;
        for (auto& entry : sessions)
            settled &= entry.second.fade.step(entry.second, speaking);
        if (!speaking && (settled || now >= releaseDeadline)) sessions.clear();
        if (speaking || !sessions.empty()) Sleep(settled ? 50 : 15);
    }
    for (auto& entry : sessions)
        entry.second.fade.step(entry.second, false, true);
    return 0;
}

int main() {
    if (FAILED(CoInitializeEx(nullptr, COINIT_MULTITHREADED))) return 1;
    const int result = listen();
    CoUninitialize();
    return result;
}
