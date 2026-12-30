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
