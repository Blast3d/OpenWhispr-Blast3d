#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <mmdeviceapi.h>
#include <audioclient.h>
#include <functiondiscoverykeys_devpkey.h>
#include <ksmedia.h>
#include <wrl/client.h>
#include <algorithm>
#include <chrono>
#include <cstdint>
#include <cstdio>
#include <cwchar>
#include <memory>
#include <stdexcept>
#include <string>
#include <vector>

using Microsoft::WRL::ComPtr;
using Clock = std::chrono::steady_clock;

struct CaptureError : std::runtime_error {
  std::string code;
  CaptureError(const char* code, const std::string& message) : std::runtime_error(message), code(code) {}
};

static void check(HRESULT hr, const char* code, const char* operation) {
  if (SUCCEEDED(hr)) return;
  char message[256];
  std::snprintf(message, sizeof(message), "%s (HRESULT 0x%08lx)", operation, static_cast<unsigned long>(hr));
  throw CaptureError(code, message);
}

static std::string utf8(const wchar_t* value) {
  if (!value) return {};
  const int count = WideCharToMultiByte(CP_UTF8, 0, value, -1, nullptr, 0, nullptr, nullptr);
  if (count <= 1) return {};
  std::string output(static_cast<size_t>(count), '\0');
  WideCharToMultiByte(CP_UTF8, 0, value, -1, output.data(), count, nullptr, nullptr);
  output.pop_back();
  return output;
}

static std::string json(const std::string& value) {
  std::string output = "\"";
  for (unsigned char ch : value) {
    if (ch == '"' || ch == '\\') { output += '\\'; output += static_cast<char>(ch); }
    else if (ch < 32) { char escaped[7]; std::snprintf(escaped, sizeof(escaped), "\\u%04x", ch); output += escaped; }
    else output += static_cast<char>(ch);
  }
  return output + '"';
}

static uint64_t unixMilliseconds() {
  FILETIME value;
  GetSystemTimePreciseAsFileTime(&value);
  ULARGE_INTEGER ticks; ticks.LowPart = value.dwLowDateTime; ticks.HighPart = value.dwHighDateTime;
  return (ticks.QuadPart - 116444736000000000ULL) / 10000;
}

class Handle {
 public:
  HANDLE value = nullptr;
  Handle() = default;
  explicit Handle(HANDLE value) : value(value) {}
  Handle(const Handle&) = delete;
  Handle& operator=(const Handle&) = delete;
  ~Handle() { if (value && value != INVALID_HANDLE_VALUE) CloseHandle(value); }
};

class Apartment {
 public:
  Apartment() { check(CoInitializeEx(nullptr, COINIT_MULTITHREADED), "microphone_com_failed", "COM initialization failed"); }
  ~Apartment() { CoUninitialize(); }
};

static PVOID volatile consoleStop = nullptr;
static BOOL WINAPI consoleControl(DWORD event) {
  if (event != CTRL_C_EVENT && event != CTRL_BREAK_EVENT && event != CTRL_CLOSE_EVENT) return FALSE;
  HANDLE stop = static_cast<HANDLE>(InterlockedCompareExchangePointer(&consoleStop, nullptr, nullptr));
  if (stop) SetEvent(stop);
  return TRUE;
}

class StopSignal {
 public:
  Handle event{CreateEventW(nullptr, TRUE, FALSE, nullptr)};
  StopSignal() {
    if (!event.value) throw CaptureError("microphone_event_failed", "Stop event could not be created");
    InterlockedExchangePointer(&consoleStop, event.value);
    SetConsoleCtrlHandler(consoleControl, TRUE);
  }
  ~StopSignal() { InterlockedExchangePointer(&consoleStop, nullptr); SetConsoleCtrlHandler(consoleControl, FALSE); }
};

class StdinControl {
  HANDLE input = GetStdHandle(STD_INPUT_HANDLE);
  DWORD type = input && input != INVALID_HANDLE_VALUE ? GetFileType(input) : FILE_TYPE_UNKNOWN;
  std::string line;
  void accept(char ch, HANDLE stop) {
    if (ch == '\r') return;
    if (ch == '\n') {
      if (line == "stop") SetEvent(stop);
      line.clear();
    } else if (line.size() < 64) line += ch;
  }
 public:
  void poll(HANDLE stop) {
    if (type == FILE_TYPE_UNKNOWN) { SetEvent(stop); return; }
    if (type == FILE_TYPE_CHAR) {
      DWORD mode = 0, available = 0;
      if (!GetConsoleMode(input, &mode)) { SetEvent(stop); return; }
      if (!GetNumberOfConsoleInputEvents(input, &available) || !available) return;
      INPUT_RECORD record; DWORD read = 0;
      if (!ReadConsoleInputW(input, &record, 1, &read) || !read) return;
      if (record.EventType == KEY_EVENT && record.Event.KeyEvent.bKeyDown) {
        wchar_t ch = record.Event.KeyEvent.uChar.UnicodeChar;
        if (ch == 26) SetEvent(stop);
        else if (ch == L'\r') accept('\n', stop);
        else if (ch > 0 && ch < 128) accept(static_cast<char>(ch), stop);
      }
      return;
    }
    DWORD available = 256;
    if (type == FILE_TYPE_PIPE && !PeekNamedPipe(input, nullptr, 0, nullptr, &available, nullptr)) {
      SetEvent(stop); return;
    }
    if (!available) return;
    char buffer[256]; DWORD read = 0;
    if (!ReadFile(input, buffer, std::min<DWORD>(available, sizeof(buffer)), &read, nullptr) || !read) {
      SetEvent(stop); return;
    }
    for (DWORD i = 0; i < read; ++i) accept(buffer[i], stop);
  }
};

class WaveFile {
  Handle file;
  uint32_t blockAlign;
  uint64_t dataBytes = 0;
  uint64_t factPosition = 0, dataSizePosition = 0;
  bool finalized = false;
  std::vector<BYTE> silence;
  void write(const void* data, size_t size) {
    const BYTE* bytes = static_cast<const BYTE*>(data);
    while (size) {
      DWORD written = 0, chunk = static_cast<DWORD>(std::min<size_t>(size, 4194304));
      if (!WriteFile(file.value, bytes, chunk, &written, nullptr) || !written)
        throw CaptureError("microphone_write_failed", "The microphone WAV could not be written");
      bytes += written; size -= written;
    }
  }
  uint64_t position() {
    LARGE_INTEGER zero{}, value{};
    if (!SetFilePointerEx(file.value, zero, &value, FILE_CURRENT))
      throw CaptureError("microphone_write_failed", "The microphone WAV position could not be read");
    return value.QuadPart;
  }
  void seek(uint64_t offset) {
    LARGE_INTEGER value; value.QuadPart = offset;
    if (!SetFilePointerEx(file.value, value, nullptr, FILE_BEGIN))
      throw CaptureError("microphone_write_failed", "The microphone WAV header could not be finalized");
  }
 public:
  WaveFile(const wchar_t* path, const WAVEFORMATEX* format, bool pcm)
      : blockAlign(format->nBlockAlign), silence(static_cast<size_t>(format->nBlockAlign) * 4096,
          pcm && format->wBitsPerSample == 8 ? 128 : 0) {
    file.value = CreateFileW(path, GENERIC_READ | GENERIC_WRITE, FILE_SHARE_READ, nullptr, CREATE_NEW, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (file.value == INVALID_HANDLE_VALUE)
      throw CaptureError("microphone_output_failed", "The microphone WAV path is unavailable or already exists");
    const uint32_t zero = 0, formatBytes = static_cast<uint32_t>(sizeof(WAVEFORMATEX)) + format->cbSize;
    write("RIFF", 4); write(&zero, 4); write("WAVEfmt ", 8); write(&formatBytes, 4); write(format, formatBytes);
    if (formatBytes & 1) { const BYTE pad = 0; write(&pad, 1); }
    write("fact", 4); const uint32_t factBytes = 4; write(&factBytes, 4); factPosition = position(); write(&zero, 4);
    write("data", 4); dataSizePosition = position(); write(&zero, 4);
  }
  ~WaveFile() { try { finish(); } catch (...) {} }
  uint64_t frames() const { return dataBytes / blockAlign; }
  void append(const BYTE* data, uint64_t frames) {
    const uint64_t bytes = frames * blockAlign;
    if (dataBytes + bytes > UINT32_MAX - 4096ULL)
      throw CaptureError("microphone_wav_limit", "The microphone WAV reached the supported RIFF size limit");
    if (data) write(data, static_cast<size_t>(bytes));
    else {
      uint64_t remaining = frames;
      while (remaining) { const size_t chunk = static_cast<size_t>(std::min<uint64_t>(remaining, 4096)); write(silence.data(), chunk * blockAlign); remaining -= chunk; }
    }
    dataBytes += bytes;
  }
  void finish() {
    if (finalized || !file.value || file.value == INVALID_HANDLE_VALUE) return;
    if (dataBytes & 1) { const BYTE pad = 0; write(&pad, 1); }
    const uint64_t end = position();
    if (end > UINT32_MAX + 8ULL) throw CaptureError("microphone_wav_limit", "The microphone WAV exceeded the RIFF size limit");
    const uint32_t riffBytes = static_cast<uint32_t>(end - 8), sampleFrames = static_cast<uint32_t>(frames()), bytes = static_cast<uint32_t>(dataBytes);
    seek(4); write(&riffBytes, 4); seek(factPosition); write(&sampleFrames, 4); seek(dataSizePosition); write(&bytes, 4); seek(end);
    if (!FlushFileBuffers(file.value)) throw CaptureError("microphone_write_failed", "The microphone WAV could not be flushed");
    finalized = true;
  }
};

class RunningAudio {
  IAudioClient* client;
  bool running = false;
 public:
  explicit RunningAudio(IAudioClient* client) : client(client) {}
  void start() { check(client->Start(), "microphone_start_failed", "Microphone capture could not start"); running = true; }
  void stop() { if (running) { running = false; check(client->Stop(), "microphone_stop_failed", "Microphone capture could not stop"); } }
  ~RunningAudio() { if (running) client->Stop(); }
};

static std::string deviceName(IMMDevice* device) {
  ComPtr<IPropertyStore> properties;
  check(device->OpenPropertyStore(STGM_READ, &properties), "microphone_name_failed", "Microphone properties could not be read");
  PROPVARIANT value; PropVariantInit(&value);
  const HRESULT hr = properties->GetValue(PKEY_Device_FriendlyName, &value);
  const std::string name = SUCCEEDED(hr) && value.vt == VT_LPWSTR ? utf8(value.pwszVal) : "";
  PropVariantClear(&value);
  check(hr, "microphone_name_failed", "Microphone name could not be read");
  if (name.empty()) throw CaptureError("microphone_name_failed", "The default microphone has no friendly name");
  return name;
}

int wmain(int argc, wchar_t** argv) {
  setvbuf(stdout, nullptr, _IONBF, 0);
  try {
    wchar_t* end = nullptr;
    const unsigned long seconds = argc == 3 ? std::wcstoul(argv[2], &end, 10) : 0;
    if (argc != 3 || !end || *end || !*argv[2] ||
        !std::all_of(argv[2], end, [](wchar_t ch) { return ch >= L'0' && ch <= L'9'; }) || seconds < 1 || seconds > 1800)
      throw CaptureError("microphone_arguments", "Usage: microphone.exe MIC_TEMP_WAV MAX_SECONDS (1..1800)");
    Apartment apartment;
    ComPtr<IMMDeviceEnumerator> enumerator;
    check(CoCreateInstance(__uuidof(MMDeviceEnumerator), nullptr, CLSCTX_ALL, IID_PPV_ARGS(&enumerator)), "microphone_enumerator_failed", "Audio devices could not be enumerated");
    ComPtr<IMMDevice> device;
    HRESULT selected = enumerator->GetDefaultAudioEndpoint(eCapture, eCommunications, &device);
    if (FAILED(selected)) selected = enumerator->GetDefaultAudioEndpoint(eCapture, eConsole, &device);
    check(selected, "microphone_missing", "No default recording microphone is available");
    const std::string name = deviceName(device.Get());
    ComPtr<IAudioClient> client;
    check(device->Activate(__uuidof(IAudioClient), CLSCTX_ALL, nullptr, reinterpret_cast<void**>(client.GetAddressOf())), "microphone_open_failed", "The default microphone could not be opened");
    WAVEFORMATEX* rawFormat = nullptr;
    check(client->GetMixFormat(&rawFormat), "microphone_format_failed", "The microphone mix format could not be read");
    const std::unique_ptr<WAVEFORMATEX, decltype(&CoTaskMemFree)> format(rawFormat, CoTaskMemFree);
    bool pcm = rawFormat->wFormatTag == WAVE_FORMAT_PCM, floating = rawFormat->wFormatTag == WAVE_FORMAT_IEEE_FLOAT;
    if (rawFormat->wFormatTag == WAVE_FORMAT_EXTENSIBLE && rawFormat->cbSize >= 22) {
      const auto extended = reinterpret_cast<const WAVEFORMATEXTENSIBLE*>(rawFormat);
      pcm = IsEqualGUID(extended->SubFormat, KSDATAFORMAT_SUBTYPE_PCM);
      floating = IsEqualGUID(extended->SubFormat, KSDATAFORMAT_SUBTYPE_IEEE_FLOAT);
    }
    if ((!pcm && !floating) || rawFormat->cbSize > 1024 || rawFormat->nChannels < 1 || rawFormat->nChannels > 8 ||
        rawFormat->nSamplesPerSec < 8000 || rawFormat->nSamplesPerSec > 384000 || !rawFormat->nBlockAlign ||
        rawFormat->nBlockAlign != rawFormat->nChannels * ((rawFormat->wBitsPerSample + 7) / 8) ||
        (floating && rawFormat->wBitsPerSample != 32 && rawFormat->wBitsPerSample != 64) ||
        (pcm && rawFormat->wBitsPerSample != 8 && rawFormat->wBitsPerSample != 16 && rawFormat->wBitsPerSample != 24 && rawFormat->wBitsPerSample != 32))
      throw CaptureError("microphone_format_unsupported", "The microphone mix format is not supported PCM or floating point");
    const uint64_t maximumFrames = static_cast<uint64_t>(seconds) * rawFormat->nSamplesPerSec;
    if (maximumFrames * rawFormat->nBlockAlign > UINT32_MAX - 4096ULL)
      throw CaptureError("microphone_wav_limit", "The requested microphone recording exceeds the RIFF size limit");
    check(client->Initialize(AUDCLNT_SHAREMODE_SHARED, AUDCLNT_STREAMFLAGS_EVENTCALLBACK | AUDCLNT_STREAMFLAGS_NOPERSIST,
      1000000, 0, rawFormat, nullptr), "microphone_initialize_failed", "Shared microphone capture could not be initialized");
    Handle audioEvent(CreateEventW(nullptr, FALSE, FALSE, nullptr));
    if (!audioEvent.value) throw CaptureError("microphone_event_failed", "Microphone event could not be created");
    check(client->SetEventHandle(audioEvent.value), "microphone_event_failed", "Microphone event could not be assigned");
    ComPtr<IAudioCaptureClient> capture;
    check(client->GetService(IID_PPV_ARGS(&capture)), "microphone_capture_failed", "Microphone packets are unavailable");
    StopSignal stop; StdinControl input; WaveFile wave(argv[1], rawFormat, pcm); RunningAudio audio(client.Get());
    const auto begin = Clock::now(); const uint64_t startedAt = unixMilliseconds(); audio.start();
    std::printf("{\"type\":\"started\",\"startedAtMs\":%llu,\"sampleRate\":%lu,\"channels\":%u,\"device\":%s}\n",
      static_cast<unsigned long long>(startedAt), rawFormat->nSamplesPerSec, rawFormat->nChannels, json(name).c_str());
    auto lastPacket = begin, lastStateCheck = begin;
    bool receivedPackets = false; uint32_t consecutiveTimestampErrors = 0;
    HANDLE events[] = {stop.event.value, audioEvent.value};
    while (Clock::now() - begin < std::chrono::seconds(seconds) && wave.frames() < maximumFrames) {
      input.poll(stop.event.value);
      if (WaitForSingleObject(stop.event.value, 0) == WAIT_OBJECT_0) break;
      const DWORD wait = WaitForMultipleObjects(2, events, FALSE, 25);
      if (wait == WAIT_FAILED) throw CaptureError("microphone_wait_failed", "The microphone event wait failed");
      if (wait == WAIT_OBJECT_0) break;
      UINT32 available = 0;
      check(capture->GetNextPacketSize(&available), "microphone_disconnected", "The microphone packet stream failed");
      while (available && wave.frames() < maximumFrames) {
        BYTE* data = nullptr; UINT32 frames = 0; DWORD flags = 0; UINT64 position = 0, qpc = 0;
        check(capture->GetBuffer(&data, &frames, &flags, &position, &qpc), "microphone_disconnected", "The microphone buffer could not be read");
        try {
          if (frames && !data && !(flags & AUDCLNT_BUFFERFLAGS_SILENT))
            throw CaptureError("microphone_buffer_invalid", "The microphone returned audio frames without sample data");
          const auto now = Clock::now();
          const uint64_t wallFrames = static_cast<uint64_t>(std::chrono::duration<double>(now - begin).count() * rawFormat->nSamplesPerSec);
          if (flags & AUDCLNT_BUFFERFLAGS_TIMESTAMP_ERROR) {
            if (++consecutiveTimestampErrors > 50) throw CaptureError("microphone_clock_failed", "The microphone supplied sustained invalid timestamps");
            position = wave.frames();
          } else consecutiveTimestampErrors = 0;
          const uint64_t driftLimit = static_cast<uint64_t>(rawFormat->nSamplesPerSec) * 2;
          if (position > wallFrames + driftLimit || (wallFrames > position + frames + driftLimit && receivedPackets))
            throw CaptureError("microphone_clock_drift", "The microphone timeline diverged from real time");
          if (position > wave.frames()) {
            const uint64_t gap = position - wave.frames();
            if (gap > static_cast<uint64_t>(rawFormat->nSamplesPerSec) * 5)
              throw CaptureError("microphone_clock_jump", "The microphone timeline jumped too far");
            wave.append(nullptr, std::min(gap, maximumFrames - wave.frames()));
          }
          const uint64_t skip = wave.frames() > position ? std::min<uint64_t>(wave.frames() - position, frames) : 0;
          const uint64_t keep = std::min<uint64_t>(frames - skip, maximumFrames - wave.frames());
          if (keep) wave.append((flags & AUDCLNT_BUFFERFLAGS_SILENT) || !data ? nullptr : data + skip * rawFormat->nBlockAlign, keep);
          receivedPackets = true; lastPacket = now;
        } catch (...) { capture->ReleaseBuffer(frames); throw; }
        check(capture->ReleaseBuffer(frames), "microphone_capture_failed", "The microphone buffer could not be released");
        check(capture->GetNextPacketSize(&available), "microphone_disconnected", "The microphone packet stream failed");
      }
      const auto now = Clock::now();
      if (now - lastPacket > std::chrono::seconds(2))
        throw CaptureError("microphone_no_packets", "The microphone stopped delivering audio packets");
      if (now - lastStateCheck >= std::chrono::milliseconds(250)) {
        DWORD state = 0; check(device->GetState(&state), "microphone_disconnected", "The microphone state could not be read");
        if (!(state & DEVICE_STATE_ACTIVE)) throw CaptureError("microphone_disconnected", "The selected microphone is no longer active");
        lastStateCheck = now;
      }
    }
    const auto stopped = Clock::now(); audio.stop();
    if (!receivedPackets) throw CaptureError("microphone_no_packets", "The microphone delivered no audio packets");
    const uint64_t wallFrames = std::min<uint64_t>(maximumFrames,
      static_cast<uint64_t>(std::chrono::duration<double>(stopped - begin).count() * rawFormat->nSamplesPerSec));
    if (wallFrames > wave.frames()) {
      const uint64_t gap = wallFrames - wave.frames();
      if (gap > static_cast<uint64_t>(rawFormat->nSamplesPerSec) * 2)
        throw CaptureError("microphone_clock_drift", "The microphone ended with an invalid timeline gap");
      wave.append(nullptr, gap);
    }
    wave.finish();
    std::printf("{\"type\":\"complete\",\"durationMs\":%llu,\"frames\":%llu}\n",
      static_cast<unsigned long long>(wave.frames() * 1000 / rawFormat->nSamplesPerSec), static_cast<unsigned long long>(wave.frames()));
    return 0;
  } catch (const CaptureError& error) {
    std::printf("{\"type\":\"error\",\"code\":%s,\"message\":%s}\n", json(error.code).c_str(), json(error.what()).c_str());
  } catch (const std::exception& error) {
    std::printf("{\"type\":\"error\",\"code\":\"microphone_failed\",\"message\":%s}\n", json(error.what()).c_str());
  }
  return 2;
}
