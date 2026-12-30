// Waits for the OAuth redirect on 127.0.0.1 and returns the request path, or "" on timeout.
#pragma once
#include <string>
#ifdef _WIN32
#include <winsock2.h>
typedef SOCKET socket_type;
static void close_socket(socket_type s) { closesocket(s); }
#else
#include <arpa/inet.h>
#include <sys/select.h>
#include <sys/socket.h>
#include <unistd.h>
typedef int socket_type;
static void close_socket(socket_type s) { close(s); }
#endif

static bool wait_readable(socket_type s, int seconds) {
  fd_set set;
  FD_ZERO(&set);
  FD_SET(s, &set);
  timeval limit{seconds, 0};
  return select(int(s) + 1, &set, nullptr, nullptr, &limit) > 0;
}

static std::string wait_for_redirect(int port, const std::string &expected_state) {
#ifdef _WIN32
  WSADATA wsa;
  WSAStartup(MAKEWORD(2, 2), &wsa);
#endif
  std::string path;
  socket_type server = socket(AF_INET, SOCK_STREAM, 0);
  int yes = 1;
  setsockopt(server, SOL_SOCKET, SO_REUSEADDR, reinterpret_cast<const char *>(&yes), sizeof(yes));
  sockaddr_in addr{};
  addr.sin_family = AF_INET;
  addr.sin_port = htons(static_cast<unsigned short>(port));
  addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK); // never reachable from the network
  if (bind(server, reinterpret_cast<sockaddr *>(&addr), sizeof(addr)) == 0 && listen(server, 4) == 0) {
    // browsers also ask for things like favicon.ico: keep waiting for the one with our state
    for (int attempt = 0; path.empty() && attempt < 20 && wait_readable(server, 120); attempt++) {
      socket_type client = accept(server, nullptr, nullptr);
      char buf[8192];
      int n = wait_readable(client, 5) ? int(recv(client, buf, sizeof(buf), 0)) : 0;
      std::string request(buf, n > 0 ? size_t(n) : 0);
      size_t from = request.find(' '), to = request.find(' ', from + 1);
      std::string target = from == std::string::npos || to == std::string::npos ? "" : request.substr(from + 1, to - from - 1);
      bool ours = target.find("state=" + expected_state) != std::string::npos;
      if (ours) path = target;
      std::string body = ours ? "Signed in. You can close this tab." : "Waiting.";
      std::string answer = "HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nConnection: close\r\nContent-Length: " +
                           std::to_string(body.size()) + "\r\n\r\n" + body;
      send(client, answer.data(), int(answer.size()), 0);
      close_socket(client);
    }
  }
  close_socket(server);
  return path;
}
