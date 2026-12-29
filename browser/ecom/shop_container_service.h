#ifndef BRAVE_BROWSER_ECOM_SHOP_CONTAINER_SERVICE_H_
#define BRAVE_BROWSER_ECOM_SHOP_CONTAINER_SERVICE_H_

#include <memory>
#include <string>
#include <string_view>

#include "base/functional/callback_forward.h"

class BrowserWindowInterface;
class GURL;
class Profile;
namespace base {
class DictValue;
}
namespace content {
class JavaScriptDialogManager;
class NavigationHandle;
class WebContents;
class WebUIMessageHandler;
}
namespace ecom {
// Only a specific user action can put a managed read into the waiting queue.
inline constexpr const char* ManagedReadFailureState(std::string_view code) {
  return code == "AUTH_REQUIRED" || code == "LOGIN_REQUIRED" ||
                 code.ends_with("_LOGIN_REQUIRED") ||
                 code == "VERIFICATION_REQUIRED" ||
                 code.ends_with("_VERIFICATION_REQUIRED") ||
                 code == "TASK_DIALOG_PENDING"
             ? "waiting"
             : "failed";
}

bool IsTaobaoBuyerContainer(Profile* profile, std::string_view container_id);
bool IsTaobaoMerchantContainer(Profile* profile, std::string_view container_id);
bool IsMerchantShopContainer(Profile* profile, std::string_view container_id);
GURL GetShopHomepage(Profile* profile, const std::string& container_id);
// Handles explicit foreground container opens that require session checks.
bool MaybeOpenStorefrontInContainer(BrowserWindowInterface* browser,
                                    const std::string& container_id);
void MaybeSelectShopHomepageLogin(content::NavigationHandle* navigation);
// Both trusted settings UI and authenticated native CLI use this contract.
void RunShopCommand(Profile* profile,
                    std::string request,
                    base::OnceCallback<void(std::string)> callback);
// Available through the authenticated native mailbox.
// Network-only reads allocate a tab only when a user action is required.
bool ManagedApiRead(Profile* profile, const std::string& id,
                    const std::string& container, const GURL& origin,
                    bool create, std::string_view outcome,
                    const GURL* challenge = nullptr);
content::WebContents* ManagedReadPage(Profile* profile, const std::string& id,
                                      const std::string& container, const GURL& url,
                                      bool create, std::string_view outcome);
class NativeRead;
NativeRead* XhsTaskReader(Profile* profile, const std::string& id,
                          const std::string& container, const GURL& url,
                          bool create, std::string_view step);
void RunShopTaskCommand(Profile* profile,
                        const base::DictValue& request,
                        base::OnceCallback<void(base::DictValue)> callback,
                        content::WebContents* panel = nullptr);
content::JavaScriptDialogManager* GetShopTaskDialogManager(
    content::WebContents* source);
int GetActiveShopTaskCount(Profile* profile);
enum class TaskIndicator { kNone, kRunning, kYielding, kHuman, kWaiting };
TaskIndicator GetTaskIndicator(content::WebContents* page);
bool IsLiveShopTaskWindow(BrowserWindowInterface* window);
enum class ShopTaskPopup { kUnmanaged, kBackground, kBlocked };
ShopTaskPopup PrepareShopTaskPopup(content::WebContents* source,
                                   content::WebContents* popup,
                                   const GURL& target_url);
std::unique_ptr<content::WebUIMessageHandler> CreateShopSettingsHandler();
}  // namespace ecom
#endif
