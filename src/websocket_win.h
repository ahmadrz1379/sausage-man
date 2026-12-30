// WebSocket with custom request headers, on WinHTTP.
#pragma once
#include <winhttp.h>

static std::mutex sockets_lock;
static std::map<std::string, HINTERNET> sockets;

// Blocks until the connection ends. Returns an error text, or "" after a normal close.
static std::string run_socket(const std::string &key, const std::string &url, const std::string &headers,
                              const std::function<void(const std::string &, const std::string &)> &on_event) {
  bool secure = url.compare(0, 6, "wss://") == 0;
  if (!secure && url.compare(0, 5, "ws://") != 0) return "The address must start with ws:// or wss://";
  std::wstring address = widen((secure ? "https://" : "http://") + url.substr(secure ? 6 : 5));
  URL_COMPONENTS parts{};
  parts.dwStructSize = sizeof(parts);
  wchar_t host[256], path[4096], extra[4096];
  parts.lpszHostName = host, parts.dwHostNameLength = 256;
  parts.lpszUrlPath = path, parts.dwUrlPathLength = 4096;
  parts.lpszExtraInfo = extra, parts.dwExtraInfoLength = 4096;
  if (!WinHttpCrackUrl(address.c_str(), 0, 0, &parts)) return "The address is not valid";

  HINTERNET session = WinHttpOpen(L"SausageMan", WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY, nullptr, nullptr, 0);
  HINTERNET connection = session ? WinHttpConnect(session, host, parts.nPort, 0) : nullptr;
  std::wstring target = std::wstring(path) + extra;
  HINTERNET request = connection ? WinHttpOpenRequest(connection, L"GET", target.c_str(), nullptr, nullptr, nullptr,
                                                      secure ? WINHTTP_FLAG_SECURE : 0) : nullptr;
  HINTERNET socket = nullptr;
  std::wstring lines = widen(headers);
  DWORD status = 0, size = sizeof(status);
  if (request && WinHttpSetOption(request, WINHTTP_OPTION_UPGRADE_TO_WEB_SOCKET, nullptr, 0) &&
      (lines.empty() || WinHttpAddRequestHeaders(request, lines.c_str(), DWORD(-1), WINHTTP_ADDREQ_FLAG_ADD)) &&
      WinHttpSendRequest(request, WINHTTP_NO_ADDITIONAL_HEADERS, 0, nullptr, 0, 0, 0) && WinHttpReceiveResponse(request, nullptr)) {
    WinHttpQueryHeaders(request, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER, nullptr, &status, &size, nullptr);
    if (status == 101) socket = WinHttpWebSocketCompleteUpgrade(request, 0);
  }
  if (request) WinHttpCloseHandle(request);

  std::string error;
  if (socket) {
    {
      std::lock_guard<std::mutex> guard(sockets_lock);
      sockets[key] = socket;
    }
    on_event("open", "");
    std::string message;
    char buf[8192];
    for (;;) {
      DWORD n = 0;
      WINHTTP_WEB_SOCKET_BUFFER_TYPE type;
      if (WinHttpWebSocketReceive(socket, buf, sizeof(buf), &n, &type) != NO_ERROR) break;
      if (type == WINHTTP_WEB_SOCKET_CLOSE_BUFFER_TYPE) break;
      if (message.size() < 10 * 1024 * 1024) message.append(buf, n);
      if (type == WINHTTP_WEB_SOCKET_UTF8_MESSAGE_BUFFER_TYPE) on_event("text", message);
      else if (type == WINHTTP_WEB_SOCKET_BINARY_MESSAGE_BUFFER_TYPE) on_event("binary", message);
      else continue; // a fragment
      message.clear();
    }
    std::lock_guard<std::mutex> guard(sockets_lock);
    if (sockets.erase(key)) WinHttpCloseHandle(socket); // otherwise close_socket_key did it
  } else {
    error = status ? "The server answered " + std::to_string(status) : "Could not connect";
  }
  if (connection) WinHttpCloseHandle(connection);
  if (session) WinHttpCloseHandle(session);
  return error;
}

static bool send_socket(const std::string &key, const std::string &text) {
  std::lock_guard<std::mutex> guard(sockets_lock);
  auto found = sockets.find(key);
  return found != sockets.end() &&
         WinHttpWebSocketSend(found->second, WINHTTP_WEB_SOCKET_UTF8_MESSAGE_BUFFER_TYPE,
                              const_cast<char *>(text.data()), DWORD(text.size())) == NO_ERROR;
}

static void close_socket_key(const std::string &key) {
  std::lock_guard<std::mutex> guard(sockets_lock);
  auto found = sockets.find(key);
  if (found == sockets.end()) return;
  WinHttpWebSocketShutdown(found->second, WINHTTP_WEB_SOCKET_SUCCESS_CLOSE_STATUS, nullptr, 0);
  WinHttpCloseHandle(found->second); // ends the receive loop even if the server stays silent
  sockets.erase(found);
}
