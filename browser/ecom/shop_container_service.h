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
content::WebContents* ManagedReadPage(Profile* profile, const std::string& id,
                                      const std::string& container, const GURL& url,
                                      bool create, std::string_view outcome);
class NativeRead;
NativeRead* XhsTaskReader(Profile* profile, const std::string& id,
                          const std::string& container, const GURL& url,
                          bool create, std::string_view step,
                          std::string_view card_id = {}, bool resume_card = false,
                          std::string* previous_card = nullptr);
void RunShopTaskCommand(Profile* profile,
                        const base::DictValue& request,
                        base::OnceCallback<void(base::DictValue)> callback,
                        bool from_panel = false);
content::JavaScriptDialogManager* GetShopTaskDialogManager(
    content::WebContents* source);
int GetActiveShopTaskCount(Profile* profile);
bool IsLiveShopTaskWindow(BrowserWindowInterface* window);
enum class ShopTaskPopup { kUnmanaged, kBackground, kBlocked };
ShopTaskPopup PrepareShopTaskPopup(content::WebContents* source,
                                   content::WebContents* popup,
                                   const GURL& target_url);
std::unique_ptr<content::WebUIMessageHandler> CreateShopSettingsHandler();
}  // namespace ecom
#endif
