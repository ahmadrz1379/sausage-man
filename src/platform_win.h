// Windows side of the platform interface used by main.cpp. All strings are UTF-8.
#pragma once
#include <commdlg.h>
#include <shlobj.h>
#include <shellapi.h>
#include <wincrypt.h>
#include <shobjidl.h>
#include <vector>

static std::wstring widen(const std::string &s) {
  int n = MultiByteToWideChar(CP_UTF8, 0, s.data(), int(s.size()), nullptr, 0);
  std::wstring w(n, 0);
  MultiByteToWideChar(CP_UTF8, 0, s.data(), int(s.size()), &w[0], n);
  return w;
}
static std::string narrow(const std::wstring &w) {
  int n = WideCharToMultiByte(CP_UTF8, 0, w.data(), int(w.size()), nullptr, 0, nullptr, nullptr);
  std::string s(n, 0);
  WideCharToMultiByte(CP_UTF8, 0, w.data(), int(w.size()), &s[0], n, nullptr, nullptr);
  return s;
}

static std::string env_var(const char *name) {
  wchar_t value[MAX_PATH];
  DWORD n = GetEnvironmentVariableW(widen(name).c_str(), value, MAX_PATH);
  return n < MAX_PATH ? narrow(std::wstring(value, n)) : std::string();
}

// %APPDATA%\SausageMan, or SAUSAGE_DATA (used by the tests).
static std::string data_dir() {
  std::string dir = env_var("SAUSAGE_DATA");
  if (dir.empty()) {
    wchar_t path[MAX_PATH];
    SHGetFolderPathW(nullptr, CSIDL_APPDATA, nullptr, 0, path);
    dir = narrow(path) + "\\SausageMan";
  }
  CreateDirectoryW(widen(dir).c_str(), nullptr);
  return dir + "\\";
}

// A missing file reads as empty; false means it exists but cannot be read.
static bool read_file(const std::string &path, std::string &s) {
  HANDLE f = CreateFileW(widen(path).c_str(), GENERIC_READ, FILE_SHARE_READ, nullptr, OPEN_EXISTING, 0, nullptr);
  if (f == INVALID_HANDLE_VALUE) return GetLastError() == ERROR_FILE_NOT_FOUND;
  char buf[65536];
  DWORD n = 0;
  bool ok;
  while ((ok = ReadFile(f, buf, sizeof(buf), &n, nullptr) != 0) && n) s.append(buf, n);
  CloseHandle(f);
  return ok;
}

// Write to a temp file, then swap it in: a crash never leaves half a file.
static bool write_file(const std::string &path, const std::string &s) {
  std::wstring target = widen(path), tmp = target + L".tmp";
  HANDLE f = CreateFileW(tmp.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_ALWAYS, 0, nullptr);
  if (f == INVALID_HANDLE_VALUE) return false;
  DWORD n = 0;
  bool ok = WriteFile(f, s.data(), DWORD(s.size()), &n, nullptr) && n == s.size() && FlushFileBuffers(f);
  CloseHandle(f);
  return ok && MoveFileExW(tmp.c_str(), target.c_str(), MOVEFILE_REPLACE_EXISTING);
}

// data.json is encrypted for the current Windows user. Plain files from older versions still load.
static const char SEALED[] = "SMENC1\n";

static bool seal(const std::string &plain, std::string &out) {
  DATA_BLOB in{DWORD(plain.size()), reinterpret_cast<BYTE *>(const_cast<char *>(plain.data()))}, blob{};
  if (!CryptProtectData(&in, L"SausageMan", nullptr, nullptr, nullptr, CRYPTPROTECT_UI_FORBIDDEN, &blob)) return false;
  out = SEALED + std::string(reinterpret_cast<char *>(blob.pbData), blob.cbData);
  LocalFree(blob.pbData);
  return true;
}

static bool unseal(std::string &data) {
  size_t mark = sizeof(SEALED) - 1;
  if (data.compare(0, mark, SEALED) != 0) return true;
  DATA_BLOB in{DWORD(data.size() - mark), reinterpret_cast<BYTE *>(&data[mark])}, blob{};
  if (!CryptUnprotectData(&in, nullptr, nullptr, nullptr, nullptr, CRYPTPROTECT_UI_FORBIDDEN, &blob)) return false;
  data.assign(reinterpret_cast<char *>(blob.pbData), blob.cbData);
  LocalFree(blob.pbData);
  return true;
}

static void open_browser(const std::string &url) {
  ShellExecuteW(nullptr, L"open", widen(url).c_str(), nullptr, nullptr, SW_SHOWNORMAL);
}

static void remove_file(const std::string &path) { DeleteFileW(widen(path).c_str()); }

static std::mutex running_lock;
static std::map<std::string, HANDLE> running; // streams that can be stopped

// Children die with the app, even a stream that is idle.
static HANDLE kill_on_exit_job() {
  HANDLE job = CreateJobObjectW(nullptr, nullptr);
  JOBOBJECT_EXTENDED_LIMIT_INFORMATION info{};
  info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
  SetInformationJobObject(job, JobObjectExtendedLimitInformation, &info, sizeof(info));
  return job;
}

// Runs the system curl with a config file on stdin, so tokens never show in the process list.
static bool run_command(std::wstring cmd, const std::string &config, const std::string &key, const ChunkFn &on_out,
                        std::string &err) {
  static std::mutex spawning; // two requests at once must not inherit each other's pipes
  std::unique_lock<std::mutex> lock(spawning);
  SECURITY_ATTRIBUTES sa{sizeof(sa), nullptr, TRUE};
  HANDLE in_r = nullptr, in_w = nullptr, out_r = nullptr, out_w = nullptr, err_r = nullptr, err_w = nullptr;
  if (!CreatePipe(&in_r, &in_w, &sa, 0) || !CreatePipe(&out_r, &out_w, &sa, 0) || !CreatePipe(&err_r, &err_w, &sa, 1 << 16)) {
    for (HANDLE h : {in_r, in_w, out_r, out_w, err_r, err_w})
      if (h) CloseHandle(h);
    err = "Could not create pipes";
    return true;
  }
  SetHandleInformation(in_w, HANDLE_FLAG_INHERIT, 0);
  SetHandleInformation(out_r, HANDLE_FLAG_INHERIT, 0);
  SetHandleInformation(err_r, HANDLE_FLAG_INHERIT, 0);

  STARTUPINFOW si{};
  si.cb = sizeof(si);
  si.dwFlags = STARTF_USESTDHANDLES;
  si.hStdInput = in_r;
  si.hStdOutput = out_w;
  si.hStdError = err_w;
  PROCESS_INFORMATION pi{};
  BOOL ok = CreateProcessW(nullptr, &cmd[0], nullptr, nullptr, TRUE,
                           CREATE_NO_WINDOW, nullptr, nullptr, &si, &pi);
  CloseHandle(in_r);
  CloseHandle(out_w);
  CloseHandle(err_w);
  if (ok) {
    static HANDLE job = kill_on_exit_job();
    AssignProcessToJobObject(job, pi.hProcess);
    if (!key.empty()) {
      std::lock_guard<std::mutex> guard(running_lock);
      running[key] = pi.hProcess;
    }
  }
  lock.unlock();

  DWORD n = 0;
  if (ok)
    for (size_t off = 0; off < config.size(); off += n)
      if (!WriteFile(in_w, config.data() + off, DWORD(config.size() - off), &n, nullptr))
        break;
  CloseHandle(in_w);
  char buf[8192];
  while (ReadFile(out_r, buf, sizeof(buf), &n, nullptr) && n) on_out(std::string(buf, n));
  CloseHandle(out_r);
  while (ReadFile(err_r, buf, sizeof(buf), &n, nullptr) && n) err.append(buf, n);
  CloseHandle(err_r);
  if (ok) {
    std::lock_guard<std::mutex> guard(running_lock);
    running.erase(key);
    CloseHandle(pi.hProcess);
    CloseHandle(pi.hThread);
  }
  return ok != 0;
}

static void run_curl(const std::string &config, const std::string &key, const ChunkFn &on_out, std::string &err) {
  wchar_t sys[MAX_PATH];
  GetSystemDirectoryW(sys, MAX_PATH); // full path: never pick up a curl.exe planted next to us
  std::wstring cmd = L"\"" + std::wstring(sys) + L"\\curl.exe\" -q -K -";
  if (!run_command(cmd, config, key, on_out, err)) err = "Could not start curl.exe";
}

// quoting as the C runtime splits it again
static std::wstring quote_arg(const std::wstring &a) {
  std::wstring out = L"\"";
  size_t slashes = 0;
  for (wchar_t c : a) {
    if (c == L'\\') { slashes++; continue; }
    out.append(c == L'"' ? slashes * 2 + 1 : slashes, L'\\');
    slashes = 0;
    out += c;
  }
  out.append(slashes * 2, L'\\');
  return out + L"\"";
}

// Looked up in SAUSAGE_GRPCURL and PATH only, never in the current folder.
static std::wstring find_grpcurl() {
  std::string chosen = env_var("SAUSAGE_GRPCURL");
  if (!chosen.empty()) return widen(chosen);
  std::vector<wchar_t> buf(32768);
  DWORD n = GetEnvironmentVariableW(L"PATH", buf.data(), DWORD(buf.size()));
  std::wstring path(buf.data(), n < buf.size() ? n : 0);
  for (size_t from = 0, to; from < path.size(); from = to + 1) {
    to = path.find(L';', from);
    if (to == std::wstring::npos) to = path.size();
    std::wstring file = path.substr(from, to - from) + L"\\grpcurl.exe";
    if (file.size() > 14 && file[1] == L':' && GetFileAttributesW(file.c_str()) != INVALID_FILE_ATTRIBUTES) return file;
  }
  return L"";
}

static void run_grpcurl(const std::vector<std::string> &args, const std::string &input, const ChunkFn &on_out, std::string &err) {
  std::wstring program = find_grpcurl();
  std::wstring cmd = quote_arg(program);
  for (const auto &a : args) cmd += L" " + quote_arg(widen(a));
  if (program.empty() || !run_command(cmd, input, "", on_out, err)) err = "grpcurl was not found. Install it and put it on PATH.";
}

static std::string pick_folder(void *window) {
  std::string path;
  IFileOpenDialog *dialog = nullptr;
  if (FAILED(CoCreateInstance(CLSID_FileOpenDialog, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&dialog)))) return path;
  dialog->SetOptions(FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM | FOS_NOCHANGEDIR);
  IShellItem *item = nullptr;
  if (SUCCEEDED(dialog->Show(static_cast<HWND>(window))) && SUCCEEDED(dialog->GetResult(&item))) {
    wchar_t *name = nullptr;
    if (SUCCEEDED(item->GetDisplayName(SIGDN_FILESYSPATH, &name))) path = narrow(name);
    CoTaskMemFree(name);
    item->Release();
  }
  dialog->Release();
  return path;
}

static void stop_curl(const std::string &key) {
  std::lock_guard<std::mutex> guard(running_lock);
  auto found = running.find(key);
  if (found != running.end()) TerminateProcess(found->second, 0);
}

// Native open or save dialog; empty means cancelled. Call on the UI thread.
static std::string pick_file(void *window, bool save, const std::string &name) {
  wchar_t file[MAX_PATH] = L"";
  wcsncpy_s(file, widen(name).c_str(), _TRUNCATE);
  OPENFILENAMEW of{};
  of.lStructSize = sizeof(of);
  of.hwndOwner = static_cast<HWND>(window);
  of.lpstrFile = file;
  of.nMaxFile = MAX_PATH;
  of.Flags = OFN_NOCHANGEDIR | (save ? OFN_OVERWRITEPROMPT : OFN_FILEMUSTEXIST);
  bool picked = (save ? GetSaveFileNameW(&of) : GetOpenFileNameW(&of)) != 0;
  return picked ? narrow(file) : std::string();
}

static std::string load_ui() {
  HINSTANCE inst = GetModuleHandleW(nullptr);
  HRSRC res = FindResourceW(inst, L"UI", MAKEINTRESOURCEW(10));
  return std::string(static_cast<const char *>(LockResource(LoadResource(inst, res))), SizeofResource(inst, res));
}

static void fatal(const std::string &message) {
  MessageBoxW(nullptr, widen(message).c_str(), L"SausageMan", MB_ICONERROR);
}
