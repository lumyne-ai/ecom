// Copyright 2026 Ecom Authors. All rights reserved.
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. https://mozilla.org/MPL/2.0/.
#include "brave/browser/ecom/shop_manager_ui.h"
#include "brave/browser/ecom/taobao_product_navigation.h"
#include "brave/browser/ecom/url_routing.h"
#include "brave/browser/ecom/url_routing_rules.h"

#include <algorithm>
#include <string>
#include <utility>

#include "base/command_line.h"
#include "base/files/file_util.h"
#include "base/functional/bind.h"
#include "base/strings/string_number_conversions.h"
#include "base/task/thread_pool.h"
#include "build/build_config.h"
#include "base/memory/ref_counted_memory.h"
#include "base/memory/weak_ptr.h"
#include "brave/browser/ecom/memory_snapshot.h"
#include "brave/browser/ecom/memory_actions.h"
#include "base/json/json_reader.h"
#include "base/json/json_writer.h"
#include "brave/browser/ecom/shop_container_service.h"
#include "brave/browser/ecom/shop_manager/shop_manager_resources.h"
#include "chrome/browser/browser_process.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/navigator/browser_navigator.h"
#include "chrome/browser/ui/navigator/browser_navigator_params.h"
#include "content/public/browser/web_contents.h"
#include "content/public/browser/web_ui.h"
#include "content/public/browser/web_ui_data_source.h"
#include "content/public/browser/web_ui_message_handler.h"
#include "net/base/url_util.h"
#include "ui/base/page_transition_types.h"
#include "ui/base/window_open_disposition.h"
#include "url/gurl.h"

#if BUILDFLAG(IS_MAC)
#include "base/apple/bundle_locations.h"
#endif

namespace ecom {
namespace {
constexpr std::string_view kShopFiles[] = {
    "index.html", "manager.css", "manager.js", "model.js",
    "routing.html", "routing.css", "routing.js", "routing-model.js",
    "memory.html", "memory.css", "memory.js", "tasks.html", "tasks.css",
    "tasks.js", "product-status.html", "product-status.js"};

base::FilePath LiveShopDirectory() {
#if BUILDFLAG(IS_MAC)
  if (base::apple::MainBundleIdentifier() == "app.ecom.browser.dev" &&
      base::CommandLine::ForCurrentProcess()->HasSwitch("ecom-dev-live-ui")) {
    const auto app = base::apple::OuterBundlePath();
    const auto build = app.DirName().DirName();
    if (app.BaseName().value() == "Ecom Dev.app" &&
        app.DirName().BaseName().value() == "mac-dev" &&
        build.BaseName().value() == ".brave-build") {
      return build.DirName().AppendASCII("browser/ecom/shop_manager");
    }
  }
#endif
  return {};
}

// Only the fixed WebUI filenames below can reach this worker. Never accept
// paths from a URL parameter or a command line flag.
scoped_refptr<base::RefCountedMemory> ReadLiveShopFile(
    const base::FilePath& directory,
    std::string name,
    std::string fallback) {
  auto result = [](std::string text) {
    return base::MakeRefCounted<base::RefCountedString>(std::move(text));
  };
  if (base::MakeAbsoluteFilePath(directory) != directory) {
    return result(std::move(fallback));
  }
  if (name == "dev-live.json") {
    base::DictValue versions;
    for (const auto file : kShopFiles) {
      const auto path = directory.AppendASCII(file);
      base::File::Info info;
      if (!base::IsLink(path) && base::GetFileInfo(path, &info) &&
          info.size > 0 && !info.is_directory) {
        versions.Set(file, base::NumberToString(
                               info.last_modified.ToInternalValue()));
      }
    }
    return result(base::WriteJson(versions).value_or("{}"));
  }
  auto read = [&](std::string_view file, std::string& text) {
    const auto path = directory.AppendASCII(file);
    return !base::IsLink(path) &&
           base::ReadFileToStringWithMaxSize(path, &text, 2 * 1024 * 1024) &&
           !text.empty();
  };
  if (name.empty() || name == "routing.html") {
    name = "index.html";
  }
  std::string text;
  if (!read(name, text)) {
    return result(std::move(fallback));
  }
  if (name == "index.html") {
    constexpr std::string_view marker = "<!-- ECOM_ROUTING_VIEW -->";
    const auto pos = text.find(marker);
    std::string routing;
    if (pos == std::string::npos || !read("routing.html", routing)) {
      return result(std::move(fallback));
    }
    text.replace(pos, marker.size(), routing);
  }
  if (name.ends_with(".html")) {
    text += R"(<script type="module" src="dev-live.js"></script>)";
  }
  return result(std::move(text));
}


std::string ProductLoginContainer(Profile* profile, const GURL& url) {
  std::string error;
  if (url.scheme() != "chrome" || url.host() != kShopManagerHost ||
      url.path() != "/product-status.html" ||
      !net::GetValueForKeyInQuery(url, "error", &error) ||
      error != "PRODUCT_LOGIN_REQUIRED") {
    return {};
  }

  std::string id;
  if (!net::GetValueForKeyInQuery(url, "containerId", &id)) {
    // Older restored status tabs predate the pinned buyer ID.
    const auto state = RunUrlRoutingCommand(
        profile, base::DictValue().Set("method", "routing.list"));
    const auto* configuration = state.FindDict("configuration");
    const auto* rules = configuration ? configuration->FindList("rules") : nullptr;
    if (rules) {
      for (const auto& entry : *rules) {
        const auto* rule = entry.GetIfDict();
        if (rule && IsMerchantOnlyUrlRoutingRule(*rule)) {
          if (const auto* saved = rule->FindString("containerId")) {
            id = *saved;
          }
          break;
        }
      }
    }
  }
  return IsTaobaoBuyerContainer(profile, id) ? id : std::string();
}

class MemoryHandler final : public content::WebUIMessageHandler {
 public:
  void RegisterMessages() override {
    web_ui()->RegisterMessageCallback(
        "ecomProductNavigationPending",
        base::BindRepeating(&MemoryHandler::ProductNavigationPending,
                            base::Unretained(this)));
    web_ui()->RegisterMessageCallback(
        "ecomOpenProductBuyerLogin",
        base::BindRepeating(&MemoryHandler::OpenProductBuyerLogin,
                            base::Unretained(this)));
    web_ui()->RegisterMessageCallback("ecomMemorySnapshot",
        base::BindRepeating(&MemoryHandler::Read, base::Unretained(this)));
    web_ui()->RegisterMessageCallback("ecomMemoryCommand",
        base::BindRepeating(&MemoryHandler::Command, base::Unretained(this)));
    web_ui()->RegisterMessageCallback("ecomRoutingCommand",
        base::BindRepeating(&MemoryHandler::Routing, base::Unretained(this)));
    web_ui()->RegisterMessageCallback(
        "ecomShopTaskPanelCommand",
        base::BindRepeating(&MemoryHandler::TaskPanelCommand,
                            base::Unretained(this)));
  }
 private:
  void TaskPanelCommand(const base::ListValue& args) {
    const auto& page = web_ui()->GetWebContents()->GetLastCommittedURL();
    if (args.size() != 2 || !args[0].is_string() || !args[1].is_string() ||
        args[1].GetString().size() > 8192 || page.host() != kShopManagerHost ||
        page.path() != "/tasks.html") {
      return;
    }
    auto request =
        base::JSONReader::ReadDict(args[1].GetString(), base::JSON_PARSE_RFC);
    const auto* method = request ? request->FindString("method") : nullptr;
    AllowJavascript();
    if (!method || (*method != "task.list" && *method != "task.preview" &&
                    *method != "task.embed" && *method != "task.unembed" &&
                    *method != "task.input-delays" &&
                    *method != "task.show" && *method != "task.stop" &&
                    *method != "task.handoff" && *method != "task.resume" &&
                    *method != "task.dialog-takeover" &&
                    *method != "task.dialog-respond")) {
      Done(args[0].Clone(), base::DictValue()
                                .Set("ok", false)
                                .Set("error", base::DictValue().Set(
                                                  "code", "UNSUPPORTED_COMMAND")));
      return;
    }
    request->Remove("deferActivation");
    RunShopTaskCommand(Profile::FromWebUI(web_ui()), *request,
                       base::BindOnce(&MemoryHandler::Done, weak_.GetWeakPtr(),
                                      args[0].Clone()), web_ui()->GetWebContents());
  }

  void ProductNavigationPending(const base::ListValue& args) {
    if (args.size() != 1 || !args[0].is_string()) {
      return;
    }
    AllowJavascript();
    ResolveJavascriptCallback(
        args[0], base::Value(IsTaobaoProductNavigationPending(
                     web_ui()->GetWebContents())));
  }

  void OpenProductBuyerLogin(const base::ListValue& args) {
    if (args.size() != 1 || !args[0].is_string()) {
      return;
    }
    AllowJavascript();
    auto* profile = Profile::FromWebUI(web_ui());
    const auto id =
        ProductLoginContainer(profile, web_ui()->GetWebContents()->GetLastCommittedURL());
    if (id.empty()) {
      ResolveJavascriptCallback(args[0], base::Value(false));
      return;
    }
    auto request = base::WriteJson(base::DictValue()
                                       .Set("method", "shops.open")
                                       .Set("containerId", id)
                                       .Set("service", "buyer-login"));
    if (!request) {
      ResolveJavascriptCallback(args[0], base::Value(false));
      return;
    }
    RunShopCommand(profile, std::move(*request),
                   base::BindOnce(&MemoryHandler::ProductLoginOpened,
                                  weak_.GetWeakPtr(), args[0].Clone()));
  }

  void ProductLoginOpened(base::Value callback, std::string response) {
    if (!IsJavascriptAllowed()) {
      return;
    }
    const auto result = base::JSONReader::ReadDict(response, base::JSON_PARSE_RFC);
    ResolveJavascriptCallback(
        callback, base::Value(result && result->FindBool("ok").value_or(false)));
  }

  void Routing(const base::ListValue& args) {
    if (args.size() != 2 || !args[0].is_string() || !args[1].is_string()) return;
    if (args[1].GetString().size() > 24000) {
      AllowJavascript();
      Done(args[0].Clone(), base::DictValue().Set("ok", false)
          .Set("error", base::DictValue().Set("code", "ROUTING_REQUEST_TOO_LARGE")));
      return;
    }
    auto request = base::JSONReader::ReadDict(args[1].GetString(), base::JSON_PARSE_RFC);
    if (!request) return;
    AllowJavascript();
    Done(args[0].Clone(), RunUrlRoutingCommand(Profile::FromWebUI(web_ui()), *request));
  }
  void Command(const base::ListValue& args) {
    if (args.size() != 2 || !args[0].is_string() || !args[1].is_string() || args[1].GetString().size() > 4096) return;
    auto request = base::JSONReader::ReadDict(args[1].GetString(), base::JSON_PARSE_RFC);
    if (!request) return;
    AllowJavascript();
    Done(args[0].Clone(), RunMemoryTabCommand(Profile::FromWebUI(web_ui()), *request));
  }
  void Read(const base::ListValue& args) {
    if (args.size() != 1 || !args[0].is_string()) return;
    AllowJavascript();
    GetMemorySnapshot(Profile::FromWebUI(web_ui()), base::BindOnce(
        &MemoryHandler::Done, weak_.GetWeakPtr(), args[0].Clone()));
  }
  void Done(base::Value callback, base::DictValue snapshot) {
    if (IsJavascriptAllowed())
      ResolveJavascriptCallback(callback, base::Value(std::move(snapshot)));
  }
  base::WeakPtrFactory<MemoryHandler> weak_{this};
};
}
void OpenShopManager(Profile* profile) {
  if (!profile || profile->IsOffTheRecord()) {
    return;
  }
  NavigateParams params(profile, GURL(kShopManagerURL),
                        ui::PAGE_TRANSITION_AUTO_TOPLEVEL);
  params.disposition = WindowOpenDisposition::SINGLETON_TAB;
  Navigate(&params);
}

void OpenShopTaskPanel(BrowserWindowInterface* browser) {
  NavigateParams params(browser, GURL("chrome://shops/tasks.html"),
                        ui::PAGE_TRANSITION_AUTO_TOPLEVEL);
  params.disposition = WindowOpenDisposition::SINGLETON_TAB;
  Navigate(&params);
}

ShopManagerUI::ShopManagerUI(content::WebUI* web_ui)
    : content::WebUIController(web_ui) {
  auto* source = content::WebUIDataSource::CreateAndAdd(
      Profile::FromWebUI(web_ui), kShopManagerHost);
  source->AddString("locale", g_browser_process->GetApplicationLocale());
  source->UseStringsJs();
  const auto live = LiveShopDirectory();
  source->SetRequestFilter(
      base::BindRepeating([](bool dev, const std::string& request_path) {
        const auto path = request_path.substr(0, request_path.find_first_of("?#"));
        return path.empty() || path.starts_with("icons/") ||
               std::ranges::find(kShopFiles, path) != std::end(kShopFiles) ||
               (dev && (path == "dev-live.js" || path == "dev-live.json"));
      }, !live.empty()),
      base::BindRepeating([](const base::FilePath& directory,
                             const std::string& request_path,
                             content::WebUIDataSource::GotDataCallback done) {
        const auto path = request_path.substr(0, request_path.find_first_of("?#"));
        const char* data = kShopManagerHtml;
        if (path == "manager.css") {
          data = kShopManagerCss;
        } else if (path == "manager.js") {
          data = kShopManagerJs;
        } else if (path == "model.js") {
          data = kShopManagerModel;
        } else if (path == "routing.html") {
          data = kShopManagerRoutingHtml;
        } else if (path == "routing-model.js") {
          data = kShopManagerRoutingModel;
        } else if (path == "routing.js") {
          data = kShopManagerRoutingJs;
        } else if (path == "routing.css") {
          data = kShopManagerRoutingCss;
        } else if (path == "product-status.html") {
          data = kShopManagerProductStatusHtml;
        } else if (path == "product-status.js") {
          data = kShopManagerProductStatusJs;
        } else if (path == "memory.html") {
          data = kShopManagerMemoryHtml;
        } else if (path == "memory.js") {
          data = kShopManagerMemoryJs;
        } else if (path == "memory.css") {
          data = kShopManagerMemoryCss;
        } else if (path == "tasks.html") {
          data = kShopManagerTasksHtml;
        } else if (path == "tasks.js") {
          data = kShopManagerTasksJs;
        } else if (path == "tasks.css") {
          data = kShopManagerTasksCss;
        } else if (path.starts_with("icons/")) {
          data = nullptr;
          for (int i = 0; i < 11; ++i) {
            if (path == "icons/" + std::to_string(i) + ".svg") {
              data = kShopIcons[i];
            }
          }
          if (!data) {
            std::move(done).Run(nullptr);
            return;
          }
        }
        if (!directory.empty() && !path.starts_with("icons/")) {
          base::ThreadPool::PostTaskAndReplyWithResult(
              FROM_HERE, {base::MayBlock()},
              base::BindOnce(&ReadLiveShopFile, directory, path,
                             std::string(path.starts_with("dev-live.") ? "" : data)),
              std::move(done));
          return;
        }
        std::move(done).Run(
            base::MakeRefCounted<base::RefCountedString>(std::string(data)));
      }, live));
  web_ui->AddMessageHandler(CreateShopSettingsHandler());
  web_ui->AddMessageHandler(std::make_unique<MemoryHandler>());
}
}  // namespace ecom
