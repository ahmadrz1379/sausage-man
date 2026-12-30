#include <filesystem>
#include <functional>
#include <map>
#include <mutex>
#include <string>
#include <thread>
#include "redirect.h"
#include "webview/webview.h"

using webview::detail::json_escape;
using ChunkFn = std::function<void(const std::string &)>;

#ifdef _WIN32
#include "platform_win.h"
#else
#include "platform_posix.h"
#endif
#ifdef _WIN32
#include "websocket_win.h"
#endif

// The page only names .json files inside a folder the user picked.
static bool inside(const std::string &rel) {
  return !rel.empty() && rel[0] != '/' && rel.find("..") == std::string::npos && rel.find_first_of("\\:") == std::string::npos &&
         rel.size() > 5 && rel.compare(rel.size() - 5, 5, ".json") == 0;
}

static std::string read_folder(const std::string &dir) {
  namespace fs = std::filesystem;
  std::error_code error;
  std::string out;
  size_t total = 0;
  fs::path root = fs::u8path(dir);
  fs::recursive_directory_iterator it(root, error), end;
  for (; !error && it != end; it.increment(error)) {
    std::string name = it->path().filename().u8string();
    if (it->is_directory(error)) {
      if (name[0] == '.' || it.depth() > 20) it.disable_recursion_pending();
      continue;
    }
    bool ours = name == "_folder.json" || (name.size() > 9 && name.compare(name.size() - 9, 9, ".req.json") == 0);
    if (!ours) continue;
    std::string content;
    if (!read_file(it->path().u8string(), content) || (total += content.size()) > 20 * 1024 * 1024)
      return "{\"error\":\"A file cannot be read, or the folder is too large\"}";
    std::string rel = it->path().lexically_relative(root).generic_u8string();
    out += (out.empty() ? "" : ",") + json_escape(rel) + ":" + json_escape(content);
  }
  if (error) return "{\"error\":\"The folder cannot be read\"}";
  return "{\"files\":{" + out + "}}";
}

static const char *const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

static std::string base64(const std::string &s) {
  std::string out;
  out.reserve((s.size() + 2) / 3 * 4);
  for (size_t i = 0; i < s.size(); i += 3) {
    unsigned v = 0, n = 0;
    for (; n < 3 && i + n < s.size(); n++) v |= unsigned((unsigned char)s[i + n]) << (16 - 8 * n);
    for (unsigned c = 0; c < 4; c++) out += c <= n ? B64[(v >> (18 - 6 * c)) & 63] : '=';
  }
  return out;
}

static std::string unbase64(const std::string &s) {
  std::string out;
  unsigned v = 0, bits = 0;
  for (char c : s) {
    const char *at = c ? strchr(B64, c) : nullptr;
    if (!at) break; // padding
    v = (v << 6) | unsigned(at - B64);
    if ((bits += 6) >= 8) out += char((v >> (bits -= 8)) & 255);
  }
  return out;
}

static std::string arg(const std::string &req, int index = 0) { return webview::detail::json_parse(req, "", index); }

static std::string reply(const std::string &out, const std::string &err, bool cut = false) {
  return "{\"out\":\"" + base64(out) + "\",\"err\":" + json_escape(err) + ",\"cut\":" + (cut ? "true" : "false") + "}";
}

static int app() {
  std::string html = load_ui();
  std::string dir = data_dir(), data = dir + "data.json", cookies = dir + "cookies.txt";
#ifdef _WIN32
  // no GPU process: saves about 10 MB and this UI has nothing to accelerate
  std::wstring flags = widen(env_var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS") + " --disable-gpu");
  SetEnvironmentVariableW(L"WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", flags.c_str());
#endif
  try {
    webview::webview w(false, nullptr);
    w.set_title("Sausage Man");
    w.set_size(1200, 780, WEBVIEW_HINT_NONE);

    w.bind("appRedirect", [&](const std::string &id, const std::string &req, void *) {
      int port = atoi(arg(req, 0).c_str());
      std::string state = arg(req, 1), url = arg(req, 2);
      std::thread([&w, id, port, state, url] {
        std::thread opener([url] {
          std::this_thread::sleep_for(std::chrono::milliseconds(300)); // let the listener start
          if (url.compare(0, 8, "https://") == 0 || url.compare(0, 7, "http://") == 0) open_browser(url);
        });
        std::string path = wait_for_redirect(port, state);
        opener.join();
        w.resolve(id, 0, json_escape(path));
      }).detach();
    }, nullptr);
    w.bind("appCurl", [&](const std::string &id, const std::string &req, void *) {
      std::string config = arg(req, 0), key = arg(req, 1);
      std::thread([&w, id, config, key] {
        std::string out, err;
        bool cut = false;
        const size_t limit = 10 * 1024 * 1024; // replies are kept in memory
        run_curl(config, key, [&](const std::string &chunk) {
          size_t room = limit - out.size();
          if (chunk.size() > room) cut = true;
          out.append(chunk, 0, room);
        }, err);
        w.resolve(id, 0, reply(out, err, cut));
      }).detach();
    }, nullptr);
    w.bind("appStream", [&](const std::string &id, const std::string &req, void *) {
      std::string key = arg(req, 0), config = arg(req, 1);
      std::thread([&w, id, key, config] {
        std::string err;
        run_curl(config, key, [&](const std::string &chunk) {
          std::string js = "onStream(" + json_escape(key) + ",\"" + base64(chunk) + "\")";
          w.dispatch([&w, js] { w.eval(js); });
        }, err);
        w.resolve(id, 0, reply("", err));
      }).detach();
    }, nullptr);
    w.bind("appStop", [&](const std::string &req) -> std::string {
      stop_curl(arg(req));
      return "true";
    });
    w.bind("appLoad", [&](const std::string &) -> std::string {
      std::string s;
      // an unreadable file must not be replaced by an empty one
      if (!read_file(data, s) || !unseal(s)) {
        fatal("data.json exists but cannot be read. Close other copies and retry.");
        exit(1);
      }
      return "{\"data\":" + json_escape(s) + ",\"cookieJar\":" + json_escape(cookies) + "}";
    });
    w.bind("appSave", [&](const std::string &req) -> std::string {
      std::string sealed;
      return seal(arg(req), sealed) && write_file(data, sealed) ? "\"\"" : "\"cannot write data.json\"";
    });
    w.bind("appBackup", [&](const std::string &) -> std::string {
      std::string s;
      if (read_file(data, s)) write_file(data + ".bak", s);
      return "true";
    });
    std::string plugins = dir + "plugins.json";
    w.bind("appLoadPlugins", [&](const std::string &) -> std::string {
      std::string s;
      if (!read_file(plugins, s) || !unseal(s)) s.clear();
      return json_escape(s);
    });
    w.bind("appSavePlugins", [&](const std::string &req) -> std::string {
      std::string sealed;
      return seal(arg(req), sealed) && write_file(plugins, sealed) ? "true" : "false";
    });
    w.bind("appClearCookies", [&](const std::string &) -> std::string {
      remove_file(cookies);
      return "true";
    });
    w.bind("appReadFolder", [&](const std::string &req) -> std::string { return read_folder(arg(req)); });
    w.bind("appWriteFile", [&](const std::string &req) -> std::string {
      std::string dir = arg(req, 0), rel = arg(req, 1);
      if (!inside(rel)) return "false";
      std::error_code error;
      std::filesystem::path path = std::filesystem::u8path(dir) / std::filesystem::u8path(rel);
      std::filesystem::create_directories(path.parent_path(), error);
      return write_file(path.u8string(), arg(req, 2)) ? "true" : "false";
    });
    w.bind("appRemoveFile", [&](const std::string &req) -> std::string {
      std::string dir = arg(req, 0), rel = arg(req, 1);
      if (!inside(rel)) return "false";
      std::error_code error;
      std::filesystem::path path = std::filesystem::u8path(dir) / std::filesystem::u8path(rel);
      std::filesystem::remove(path, error);
      // drop the folder too once nothing is left in it
      if (rel.find('/') != std::string::npos && std::filesystem::is_empty(path.parent_path(), error))
        std::filesystem::remove(path.parent_path(), error);
      return "true";
    });
    w.bind("appPickFolder", [&](const std::string &id, const std::string &, void *) {
      w.dispatch([&w, id] { w.resolve(id, 0, json_escape(pick_folder(w.window().value()))); });
    }, nullptr);
    w.bind("appGrpcurl", [&](const std::string &id, const std::string &req, void *) {
      std::vector<std::string> args;
      for (std::string list = arg(req, 0), a; !(a = webview::detail::json_parse(list, "", int(args.size()))).empty();) args.push_back(a);
      std::string input = arg(req, 1);
      std::thread([&w, id, args, input] {
        std::string out, err;
        run_grpcurl(args, input, [&](const std::string &chunk) {
          if (out.size() < 10 * 1024 * 1024) out += chunk;
        }, err);
        w.resolve(id, 0, reply(out, err));
      }).detach();
    }, nullptr);
#ifdef _WIN32
    // the webview's own WebSocket cannot send headers, so those connections go through WinHTTP
    w.bind("appWsOpen", [&](const std::string &id, const std::string &req, void *) {
      std::string key = arg(req, 0), url = arg(req, 1), headers = arg(req, 2);
      std::thread([&w, id, key, url, headers] {
        std::string error = run_socket(key, url, headers, [&](const std::string &kind, const std::string &data) {
          std::string js = "onSocket(" + json_escape(key) + "," + json_escape(kind) + ",\"" + base64(data) + "\")";
          w.dispatch([&w, js] { w.eval(js); });
        });
        w.resolve(id, 0, json_escape(error));
      }).detach();
    }, nullptr);
    w.bind("appWsSend", [&](const std::string &req) -> std::string { return send_socket(arg(req, 0), arg(req, 1)) ? "true" : "false"; });
    w.bind("appWsClose", [&](const std::string &req) -> std::string {
      close_socket_key(arg(req));
      return "true";
    });
#endif
    w.bind("appPickSave", [&](const std::string &id, const std::string &req, void *) {
      std::string name = arg(req);
      w.dispatch([&w, id, name] { w.resolve(id, 0, json_escape(pick_file(w.window().value(), true, name))); });
    }, nullptr);
    // dialogs open after the callback returns: a modal inside it can deadlock the webview
    w.bind("appPickFile", [&](const std::string &id, const std::string &, void *) {
      w.dispatch([&w, id] { w.resolve(id, 0, json_escape(pick_file(w.window().value(), false, ""))); });
    }, nullptr);
    w.bind("appSaveFile", [&](const std::string &id, const std::string &req, void *) {
      std::string name = arg(req, 0), content = unbase64(arg(req, 1));
      w.dispatch([&w, id, name, content] {
        std::string path = pick_file(w.window().value(), true, name);
        bool ok = path.empty() || write_file(path, content);
        w.resolve(id, 0, ok ? "\"\"" : "\"cannot write the file\"");
      });
    }, nullptr);

#ifdef SAUSAGE_TEST
    // test builds only: run a script inside the app and let it end the process
    std::string script;
    read_file(env_var("SAUSAGE_TEST_SCRIPT"), script);
    w.bind("appExit", [&](const std::string &req) -> std::string {
      std::string result = arg(req, 1);
      write_file(env_var("SAUSAGE_TEST_RESULT"), result);
      exit(result == "ok" ? 0 : 1);
    });
    w.init(script);
#endif
    w.set_html(html);
    w.run();
    // request threads still point at w, so leave before it is destroyed
#ifndef _WIN32
    stop_all_curl(); // on Windows the job object does this
#endif
    _exit(0);
  } catch (const webview::exception &e) {
    fatal(std::string(e.what()) + " (is the system webview installed?)");
    return 1;
  }
  return 0;
}

#ifdef _WIN32
int WINAPI WinMain(HINSTANCE, HINSTANCE, LPSTR, int) { return app(); }
#else
int main() {
  signal(SIGPIPE, SIG_IGN);
  return app();
}
#endif
