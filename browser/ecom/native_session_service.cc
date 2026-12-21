#include "brave/browser/ecom/native_session_service.h"
#include "brave/browser/ecom/url_routing.h"

#include "build/build_config.h"

#if BUILDFLAG(IS_WIN)
#include <windows.h>

#include "base/base_paths.h"
#include "base/path_service.h"
#include "base/win/access_token.h"
#include "base/win/scoped_handle.h"
#include "base/win/security_descriptor.h"
#else
#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>
#endif

#include <algorithm>
#include <array>
#include <map>
#include <memory>
#include <optional>
#include <set>
#include <string>
#include <string_view>
#include <tuple>
#include <utility>

#include "base/base64.h"
#include "base/command_line.h"
#include "base/containers/span.h"
#include "base/files/file.h"
#include "base/files/file_enumerator.h"
#include "base/files/file_path.h"
#include "base/files/file_path_watcher.h"
#include "base/files/file_util.h"
#include "base/files/scoped_file.h"
#include "base/functional/bind.h"
#include "base/json/json_reader.h"
#include "base/json/json_writer.h"
#include "base/memory/raw_ptr.h"
#include "base/memory/weak_ptr.h"
#include "base/message_loop/message_pump_type.h"
#include "base/no_destructor.h"
#include "base/process/process_handle.h"
#include "base/strings/string_util.h"
#include "base/strings/string_number_conversions.h"
#include "base/task/single_thread_task_runner.h"
#include "base/threading/thread.h"
#include "base/time/time.h"
#include "base/uuid.h"
#include "base/values.h"
#include "brave/browser/ecom/business_read_service.h"
#include "brave/browser/ecom/memory_snapshot.h"
#include "brave/browser/ecom/memory_actions.h"
#include "brave/browser/ecom/page_read.h"
#include "brave/browser/ecom/xhs_research_session.h"
#include "brave/browser/ecom/qianniu_products_page.h"
#include "brave/browser/ecom/shop_container_service.h"
#include "brave/browser/ecom/sycm_read_registry.h"
#if BUILDFLAG(IS_MAC)
#include "brave/browser/ecom/xhs_note_service.h"
#endif
#include "brave/components/containers/content/browser/storage_partition_utils.h"
#include "brave/components/containers/core/browser/pref_names.h"
#include "brave/components/containers/core/browser/prefs.h"
#include "brave/components/containers/core/mojom/containers.mojom.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/profiles/profile_observer.h"
#include "components/prefs/pref_service.h"
#include "content/public/browser/storage_partition.h"
#include "content/public/browser/storage_partition_config.h"
#include "crypto/hash.h"
#include "net/base/net_errors.h"
#include "net/cookies/site_for_cookies.h"
#include "net/http/http_response_headers.h"
#include "net/traffic_annotation/network_traffic_annotation.h"
#include "services/network/public/cpp/resource_request.h"
#include "services/network/public/cpp/shared_url_loader_factory.h"
#include "services/network/public/cpp/simple_url_loader.h"
#include "services/network/public/mojom/fetch_api.mojom.h"
#include "services/network/public/mojom/url_response_head.mojom.h"
#include "url/gurl.h"
#include "url/origin.h"

namespace ecom {
namespace {

#if BUILDFLAG(IS_WIN)
const std::optional<base::win::Sid>& MailboxUser() {
  static const base::NoDestructor<std::optional<base::win::Sid>> user([] {
    auto token = base::win::AccessToken::FromCurrentProcess();
    return token ? std::optional(token->User()) : std::nullopt;
  }());
  return *user;
}

bool PrivatePath(const base::FilePath& path, bool directory) {
  const auto& user = MailboxUser();
  base::win::ScopedHandle handle(::CreateFileW(
      path.value().c_str(), READ_CONTROL | FILE_READ_ATTRIBUTES,
      FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr,
      OPEN_EXISTING, FILE_FLAG_OPEN_REPARSE_POINT | FILE_FLAG_BACKUP_SEMANTICS,
      nullptr));
  BY_HANDLE_FILE_INFORMATION info;
  if (!user || !handle.is_valid() ||
      !::GetFileInformationByHandle(handle.get(), &info) ||
      (info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) ||
      !!(info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) != directory ||
      (!directory && info.nNumberOfLinks != 1)) {
    return false;
  }
  auto security = base::win::SecurityDescriptor::FromHandle(
      handle.get(), base::win::SecurityObjectType::kFile,
      OWNER_SECURITY_INFORMATION | DACL_SECURITY_INFORMATION);
  if (!security || !security->dacl() || !security->dacl()->get() ||
      security->dacl()->get()->AceCount != 1 ||
      (directory && (!security->dacl_protected() ||
                     security->owner() != user))) {
    return false;
  }
  void* raw_ace = nullptr;
  if (!::GetAce(security->dacl()->get(), 0, &raw_ace)) {
    return false;
  }
  const auto* ace = static_cast<ACCESS_ALLOWED_ACE*>(raw_ace);
  const BYTE flags =
      directory ? CONTAINER_INHERIT_ACE | OBJECT_INHERIT_ACE : INHERITED_ACE;
  return ace->Header.AceType == ACCESS_ALLOWED_ACE_TYPE &&
         ace->Header.AceFlags == flags && ace->Mask == FILE_ALL_ACCESS &&
         ::EqualSid(const_cast<DWORD*>(&ace->SidStart), user->GetPSID());
}

bool CreateMailbox(const base::FilePath& path) {
  const auto& user = MailboxUser();
  if (!user) {
    return false;
  }
  auto security = base::win::SecurityDescriptor::CreateWithEmptyDacl();
  security.set_owner(*user);
  security.set_dacl_protected(true);
  if (!security.SetDaclEntry(*user, base::win::SecurityAccessMode::kGrant,
                             FILE_ALL_ACCESS,
                             CONTAINER_INHERIT_ACE | OBJECT_INHERIT_ACE)) {
    return false;
  }
  auto descriptor = security.ToAbsolute();
  SECURITY_ATTRIBUTES attributes{sizeof(attributes), &descriptor, FALSE};
  return ::CreateDirectoryW(path.value().c_str(), &attributes) ||
         ::GetLastError() == ERROR_ALREADY_EXISTS;
}

bool WriteExclusive(const base::FilePath& path, const std::string& text) {
  base::File file(path, base::File::FLAG_CREATE | base::File::FLAG_WRITE);
  return file.IsValid() &&
         file.WriteAtCurrentPos(base::as_byte_span(text)) == text.size();
}
#else
bool PrivatePath(const base::FilePath& path, bool directory) {
  struct stat info;
  return lstat(path.value().c_str(), &info) == 0 && info.st_uid == getuid() &&
         (info.st_mode & 0777) == (directory ? 0700 : 0600) &&
         (directory ? S_ISDIR(info.st_mode)
                    : S_ISREG(info.st_mode) && info.st_nlink == 1);
}

bool CreateMailbox(const base::FilePath& path) {
  return mkdir(path.value().c_str(), 0700) == 0 || base::PathExists(path);
}

bool WriteExclusive(const base::FilePath& path, const std::string& text) {
  int fd = open(path.value().c_str(), O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW,
                0600);
  if (fd < 0) {
    return false;
  }
  std::string_view remaining(text);
  while (!remaining.empty()) {
    ssize_t size = write(fd, remaining.data(), remaining.size());
    if (size <= 0) {
      close(fd);
      return false;
    }
    remaining.remove_prefix(size);
  }
  return close(fd) == 0;
}
#endif  // BUILDFLAG(IS_WIN)

bool SensitiveKey(const std::string& name) {
  std::string key = base::ToLowerASCII(name);
  return key.find("token") != std::string::npos ||
         key.find("cookie") != std::string::npos ||
         key.find("csrf") != std::string::npos ||
         key.find("password") != std::string::npos || key == "authorization" ||
         key == "secret" || key == "sessionid" || key == "session" ||
         key == "__tk" || key == "__dtk" || key == "loginpointid";
}

void Redact(base::Value& value) {
  if (value.is_dict()) {
    for (auto [key, child] : value.GetDict()) {
      if (SensitiveKey(key)) {
        child = base::Value("[REDACTED]");
      } else {
        Redact(child);
      }
    }
  } else if (value.is_list()) {
    for (auto& child : value.GetList()) {
      Redact(child);
    }
  } else if (value.is_string()) {
    const auto lower = base::ToLowerASCII(value.GetString());
    if (lower.find("token=") != std::string::npos ||
        lower.find("cookie=") != std::string::npos ||
        lower.find("csrf=") != std::string::npos ||
        lower.find("csrfid=") != std::string::npos ||
        lower.find("__tk=") != std::string::npos ||
        lower.find("__dtk=") != std::string::npos ||
        lower.find("loginpointid=") != std::string::npos) {
      value = base::Value("[REDACTED_URL]");
    }
  }
}

bool RoiDigits(std::string_view text) {
  return !text.empty() && text.size() <= 20 && text[0] != '0' &&
         base::ContainsOnlyChars(text, "0123456789");
}

bool RoiDate(std::string_view text) {
  return text.size() == 10 && text[4] == '-' && text[7] == '-' &&
         base::ContainsOnlyChars(text.substr(0, 4), "0123456789") &&
         base::ContainsOnlyChars(text.substr(5, 2), "0123456789") &&
         base::ContainsOnlyChars(text.substr(8, 2), "0123456789");
}

bool ValidRoiList(const base::ListValue* items, size_t maximum,
                  bool ids) {
  return items && items->size() <= maximum &&
         std::all_of(items->begin(), items->end(), [&](const auto& value) {
           if (!value.is_string())
             return false;
           const auto& text = value.GetString();
           return ids ? RoiDigits(text)
                      : !text.empty() && text.size() <= 96 &&
                            base::ContainsOnlyChars(
                                text, "abcdefghijklmnopqrstuvwxyz"
                                      "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_");
         });
}

std::string_view ItemReportDimension(std::string_view dataset) {
  static constexpr std::pair<std::string_view, std::string_view> kTables[] = {
      {"sku", "SKU"},
      {"bundle", "连带"},
      {"traffic-source-new", "流量来源(新版)"},
      {"traffic-detail-new", "流量来源详情(新版)"},
      {"traffic-audience-new", "流量来源分人群(新版)"},
      {"traffic-source", "流量来源"},
      {"traffic-detail", "流量来源详情"},
      {"traffic-audience", "流量来源分人群"},
      {"refund-overall", "整体退款分布"},
      {"refund-completed", "已完结退款"},
      {"refund-time", "退款时间分布"},
      {"refund-status", "退款后状态分布"},
      {"refund-reason", "退款原因分布"},
      {"lost-competing-shops", "流失竞店分布"},
      {"refund-sku", "退款SKU分布"},
  };
  for (const auto& [key, dimension] : kTables) {
    if (key == dataset)
      return dimension;
  }
  return {};
}

bool ValidItemTableFilters(const base::DictValue& dims) {
  if (dims.size() > 8)
    return false;
  for (const auto [key, value] : dims) {
    const auto* values = value.GetIfList();
    if (key.empty() || key.size() > 64 || !base::ContainsOnlyChars(
            key, "abcdefghijklmnopqrstuvwxyz0123456789_") ||
        !values || values->empty() || values->size() > 16)
      return false;
    for (const auto& option : *values) {
      if (!option.is_string() || option.GetString().empty() ||
          option.GetString().size() > 128)
        return false;
    }
  }
  return true;
}

std::string RoiReportId(const base::Value* value) {
  if (!value)
    return {};
  const std::string id = value->is_string()
                             ? value->GetString()
                             : base::WriteJson(*value).value_or("");
  return RoiDigits(id) ? id : std::string();
}

class NativeSessionService final : public ProfileObserver {
 public:
  NativeSessionService(Profile* profile, const GURL& allowed_origin)
      : profile_(profile),
        folder_(profile->GetPath().AppendASCII(".ecom-native-cli")),
        origin_(url::Origin::Create(allowed_origin)),
        instance_(base::Uuid::GenerateRandomV4().AsLowercaseString()),
        auth_(base::Uuid::GenerateRandomV4().AsLowercaseString()),
        ui_(base::SingleThreadTaskRunner::GetCurrentDefault()),
        io_("Ecom native CLI") {
    ui_weak_ = weak_.GetWeakPtr();
    profile_->AddObserver(this);
    base::Thread::Options options;
    options.message_pump_type = base::MessagePumpType::IO;
    if (io_.StartWithOptions(std::move(options))) {
      io_.task_runner()->PostTask(FROM_HERE,
                                  base::BindOnce(&NativeSessionService::StartIO,
                                                 base::Unretained(this)));
    }
  }

  void OnProfileWillBeDestroyed(Profile* profile) override {
    weak_.InvalidateWeakPtrs();
    requests_.clear();
    business_reads_.clear();
#if BUILDFLAG(IS_MAC)
    xhs_notes_.reset();
#endif
    pages_.clear();
    xhs_research_.clear();
    profile_->RemoveObserver(this);
    profile_ = nullptr;
    if (io_.IsRunning()) {
      io_.task_runner()->PostTask(FROM_HERE,
                                  base::BindOnce(&NativeSessionService::StopIO,
                                                 base::Unretained(this)));
      io_.Stop();
    }
  }

 private:
  void StartIO() {
    if (!CreateMailbox(folder_) || !PrivatePath(folder_, true)) {
      return;
    }
    auto endpoint = folder_.AppendASCII("endpoint.json");
    if (base::PathExists(endpoint)) {
      if (!PrivatePath(endpoint, false)) {
        return;
      }
      auto archive = folder_.AppendASCII("endpoint-" + instance_ + ".previous");
      if (base::PathExists(archive) || !base::Move(endpoint, archive)) {
        return;
      }
    }
    watcher_ = std::make_unique<base::FilePathWatcher>();
    if (!watcher_->Watch(folder_, base::FilePathWatcher::Type::kNonRecursive,
                         base::BindRepeating(&NativeSessionService::ScanIO,
                                             base::Unretained(this)))) {
      return;
    }
    base::DictValue metadata;
    metadata.Set("schemaVersion", 1);
    metadata.Set("instanceId", instance_);
    metadata.Set("authToken", auth_);
    metadata.Set("pid", static_cast<int>(base::GetCurrentProcId()));
    metadata.Set("product", "Ecom");
    metadata.Set("memorySnapshotProtocol", 1);
    metadata.Set("autoTabMemoryProtocol", 1);
    metadata.Set("restoreQueueProtocol", 1);
    metadata.Set("manualTabMemoryProtocol", 1);
    metadata.Set("urlRoutingProtocol", 1);
    metadata.Set("shopTaskProtocol", 1);
    metadata.Set("managedPageReadProtocol", 1);
    metadata.Set("sessionLoginProtocol", 1);
    metadata.Set("taobaoTaskPageProtocol", 1);
    metadata.Set("shopTaskPanelProtocol", 1);
    metadata.Set("shopTaskLifetimeProtocol", 1);
    metadata.Set("shopTaskQueryProtocol", 1);
    metadata.Set("shopTaskWaitProtocol", 1);
    metadata.Set("shopTaskFailureProtocol", 1);
    metadata.Set("shopTaskHistoryProtocol", 1);
    metadata.Set("shopTaskTabsProtocol", 1);
    metadata.Set("shopTaskDownloadsProtocol", 1);
    metadata.Set("shopTaskFramesProtocol", 1);
    metadata.Set("shopTaskDialogsProtocol", 1);
#if BUILDFLAG(IS_WIN)
    base::FilePath executable;
    if (!base::PathService::Get(base::FILE_EXE, &executable)) {
      return;
    }
#else
    const auto& executable =
        base::CommandLine::ForCurrentProcess()->GetProgram();
#endif
    metadata.Set("executable", executable.AsUTF8Unsafe());
    metadata.Set("userDataDir", folder_.DirName().DirName().AsUTF8Unsafe());
    metadata.Set("allowedOrigin", origin_.Serialize());
    if (origin_.Serialize() == "https://sycm.taobao.com") {
      metadata.Set("businessReadProtocol", 1);
      metadata.Set("businessRouteProtocol", 1);
      metadata.Set("signedDataReadProtocol", 1);
      metadata.Set("sycmRoiReportProtocol", 1);
      metadata.Set("sycmItemOverallReportProtocol", 1);
      metadata.Set("sycmItemTableReportProtocol", 1);
      metadata.Set("xhsPageSearchProtocol", 1);
      metadata.Set("xhsNoteReadProtocol", 1);
      metadata.Set("nativeReadProtocol", 1);
      metadata.Set("alibaba1688OfferProtocol", 1);
      metadata.Set("xhsResearchProtocol", 1);
      metadata.Set("xhsTaskProtocol", 1);
      metadata.Set("xhsSearchCardProtocol", 1);
      metadata.Set("backgroundPageProtocol", 1);
      metadata.Set("qianniuProductsProtocol", 1);
      metadata.Set("qianniuProductsRawProtocol", 1);
      metadata.Set("taobaoSearchProtocol", 1);
      if (SupportsSignedBusinessRoutes()) {
        metadata.Set("signedBusinessRouteProtocol", 1);
      }
#if BUILDFLAG(IS_MAC)
      metadata.Set("xhsNoteProtocol", 1);
      metadata.Set("xhsNoteReviewProtocol", 1);
#endif
      metadata.Set("businessPageOpenProtocol", 1);
      metadata.Set("businessReadRegistryHash", kSycmReadRegistryHash);
    }
    auto json = base::WriteJson(metadata);
    if (json) {
      WriteExclusive(endpoint, *json);
    }
    ScanIO(folder_, false);
  }

  void StopIO() { watcher_.reset(); }

#if BUILDFLAG(IS_MAC)
  // Read only authenticated one-use files in the existing private mailbox.
  // Do not give a renderer access to a local path.
  bool LoadXhsMedia(base::DictValue& request) {
    constexpr size_t kImageLimit = 10 * 1024 * 1024;
    constexpr size_t kTotalLimit = 24 * 1024 * 1024;
    const auto* entries = request.FindList("media");
    if (request.contains("files") || !entries || entries->empty() ||
        entries->size() > 18) {
      return false;
    }
    base::ListValue files;
    size_t total = 0;
    for (const auto& entry : *entries) {
      const auto* item = entry.GetIfDict();
      const auto* stage = item ? item->FindString("stage") : nullptr;
      const auto* digest = item ? item->FindString("sha256") : nullptr;
      const auto* type = item ? item->FindString("type") : nullptr;
      if (!stage || !base::Uuid::ParseLowercase(*stage).is_valid() ||
          !digest || digest->size() != 64 || !type ||
          (*type != "image/png" && *type != "image/jpeg")) {
        return false;
      }
      const auto path = folder_.AppendASCII(*stage + ".xhs-media");
      base::ScopedFD fd(open(path.value().c_str(),
                             O_RDONLY | O_NOFOLLOW | O_NONBLOCK));
      struct stat info;
      if (!fd.is_valid() || fstat(fd.get(), &info) || info.st_uid != getuid() ||
          (info.st_mode & 0777) != 0600 || !S_ISREG(info.st_mode) ||
          info.st_nlink != 1 || info.st_size <= 0 ||
          static_cast<size_t>(info.st_size) > kImageLimit ||
          total + static_cast<size_t>(info.st_size) > kTotalLimit) {
        return false;
      }
      base::DeleteFile(path);
      std::string bytes(static_cast<size_t>(info.st_size), '\0');
      base::File input(std::move(fd));
      std::array<uint8_t, 1> trailing;
      if (input.ReadAtCurrentPos(base::as_writable_byte_span(bytes)) != bytes.size() ||
          input.ReadAtCurrentPos(trailing) != 0 ||
          base::HexEncodeLower(crypto::hash::Sha256(bytes)) != *digest) {
        return false;
      }
      total += bytes.size();
      files.Append(base::DictValue()
                       .Set("name", "image-" + base::NumberToString(files.size() + 1) +
                                        (*type == "image/png" ? ".png" : ".jpg"))
                       .Set("type", *type)
                       .Set("data", base::Base64Encode(bytes)));
    }
    request.Remove("media");
    request.Set("files", std::move(files));
    return true;
  }
#endif

  void ScanIO(const base::FilePath&, bool error) {
    if (error || !PrivatePath(folder_, true)) {
      return;
    }
    base::FileEnumerator files(folder_, false, base::FileEnumerator::FILES,
                               FILE_PATH_LITERAL("*.request.json"));
    for (auto file = files.Next(); !file.empty(); file = files.Next()) {
      std::string name = file.BaseName().AsUTF8Unsafe();
      std::string id = name.substr(0, name.size() - 13);
      if (!base::Uuid::ParseLowercase(id).is_valid() ||
          !PrivatePath(file, false)) {
        continue;
      }
      std::string text;
      if (!base::ReadFileToStringWithMaxSize(file, &text, 32768)) {
        continue;
      }
      auto message = base::JSONReader::Read(text, base::JSON_PARSE_RFC);
      if (!message || !message->is_dict()) {
        continue;
      }
      const auto& dict = message->GetDict();
      const auto* token = dict.FindString("authToken");
      const auto* instance = dict.FindString("instanceId");
      if (!token || *token != auth_ || !instance || *instance != instance_ ||
          dict.FindInt("schemaVersion") != 1) {
        base::DictValue denied;
        denied.Set("ok", false);
        denied.Set("error", base::DictValue()
                                .Set("code", "INSTANCE_AUTH_FAILED")
                                .Set("executed", false));
        WriteResponseIO(id, std::move(denied));
        base::DeleteFile(file);
        continue;
      }
      if (base::PathExists(folder_.AppendASCII(id + ".response.json"))) {
        base::DeleteFile(file);
        continue;
      }
      base::DeleteFile(file);
#if BUILDFLAG(IS_MAC)
      auto* method = message->GetDict().FindString("method");
      if (method && (*method == "xhs.note.prepare" || *method == "xhs.note.upload") &&
          (origin_.Serialize() != "https://sycm.taobao.com" ||
           !LoadXhsMedia(message->GetDict()))) {
        WriteResponseIO(id, base::DictValue()
                                .Set("ok", false)
                                .Set("error", base::DictValue()
                                                  .Set("code", "XHS_MEDIA_INVALID")
                                                  .Set("executed", false)));
        continue;
      }
#endif
      ui_->PostTask(FROM_HERE,
                    base::BindOnce(&NativeSessionService::Dispatch, ui_weak_,
                                   id, std::move(message->GetDict())));
    }
  }

  void WriteResponseIO(const std::string& id, base::DictValue response) {
    response.Set("schemaVersion", 1);
    response.Set("instanceId", instance_);
    response.Set("operationId", id);
    auto text = base::WriteJson(response);
    if (response.contains("productRead") &&
        (!text || text->size() > 8 * 1024 * 1024)) {
      text = base::WriteJson(base::DictValue()
          .Set("schemaVersion", 1)
          .Set("instanceId", instance_)
          .Set("operationId", id)
          .Set("ok", false)
          .Set("error", base::DictValue()
              .Set("code", "PRODUCT_RESPONSE_TOO_LARGE")
              .Set("executed", true)));
    }
    if (response.contains("offer") &&
        (!text || text->size() > 2 * 1024 * 1024)) {
      text = base::WriteJson(base::DictValue()
          .Set("schemaVersion", 1)
          .Set("instanceId", instance_)
          .Set("operationId", id)
          .Set("ok", false)
          .Set("error", base::DictValue()
              .Set("code", "1688_OFFER_RESPONSE_TOO_LARGE")
              .Set("executed", true)));
    }
    if (response.FindBool("qianniuRaw").value_or(false) &&
        (!text || text->size() > QianniuProductsResponse::kMaxResponseBytes)) {
      text = base::WriteJson(base::DictValue()
          .Set("schemaVersion", 1)
          .Set("instanceId", instance_)
          .Set("operationId", id)
          .Set("ok", false)
          .Set("error", base::DictValue()
              .Set("code", "QIANNIU_RESPONSE_TOO_LARGE")
              .Set("executed", true)));
    }
    if (text && PrivatePath(folder_, true)) {
      WriteExclusive(folder_.AppendASCII(id + ".response.json"), *text);
    }
  }

  void Respond(const std::string& id, base::DictValue response) {
    io_.task_runner()->PostTask(
        FROM_HERE,
        base::BindOnce(&NativeSessionService::WriteResponseIO,
                       base::Unretained(this), id, std::move(response)));
  }

  void Fail(const std::string& id,
            const std::string& code,
            bool executed = false,
            int status = 0) {
    Respond(id, base::DictValue()
                    .Set("ok", false)
                    .Set("error", base::DictValue()
                                      .Set("code", code)
                                      .Set("executed", executed)
                                      .Set("httpStatus", status)));
  }

  void Dispatch(const std::string& id, base::DictValue request) {
    if (!profile_) {
      return;
    }
    const auto* method = request.FindString("method");
    if (method && method->starts_with("xhs.research.")) {
      ResearchXhs(id,*method,request);
      return;
    }
    if (method && method->starts_with("routing.")) {
      Respond(id, RunUrlRoutingCommand(profile_, request));
      return;
    }
    const bool taobao_search = method && *method == "taobao.search";
    if (taobao_search) {
      const auto* keyword = request.FindString("keyword");
      if (!keyword || keyword->empty() || keyword->size() > 720 ||
          keyword->find_first_of("\r\n\t") != std::string::npos) {
        Fail(id, "INVALID_ARGUMENT");
        return;
      }
      request.Set("url", TaobaoSearchPageUrl(*keyword).spec());
      method = request.FindString("method");
    }
    const bool qianniu_raw = method && *method == "qianniu.products.raw";
    const bool qianniu_products = qianniu_raw ||
        (method && *method == "qianniu.products");
    if (qianniu_products) {
      request.Set("url", kQianniuProductsUrl);
      method = request.FindString("method");
    }
    const bool xhs_note_read = method && *method == "xhs.note.get";
    const bool alibaba_offer_read = method && *method == "1688.offer.get";
    const bool item_media = method && *method == "taobao.item.media";
    const bool pdd = method && *method == "pinduoduo.overview";
    if (pdd) {
      request.Set("url", "https://mms.pinduoduo.com/sycm/goods_effect");
      method = request.FindString("method");
    }
    const bool background_page = item_media || pdd || taobao_search || qianniu_products || xhs_note_read ||
        alibaba_offer_read ||
        (method && (*method == "page.read" || *method == "media.download"));
    if (background_page) {
      const auto* url = request.FindString("url");
      const auto* target = request.FindString("containerId");
      if (url && target) {
        auto resolution = ResolveUrlRouting(profile_, GURL(*url), *target);
        if (!resolution.empty() &&
            (!resolution.FindBool("available").value_or(false) ||
             *resolution.FindString("containerId") != *target)) {
          Respond(id, base::DictValue().Set("ok", false)
              .Set("error", base::DictValue().Set("code", "URL_CONTAINER_CONFLICT")
                   .Set("executed", false)
                   .Set("diagnostics", base::DictValue().Set("routing", std::move(resolution)))));
          return;
        }
      }
    }
    if (method && (*method == "tabs.discard" || *method == "tabs.wake" || *method == "memory.operation" || *method == "tabs.protect" || method->starts_with("memory.auto.") || method->starts_with("memory.restore."))) {
      request.Set("operationId", id);
      Respond(id, RunMemoryTabCommand(profile_, request));
      return;
    }
    if (method && *method == "memory.snapshot") {
      GetMemorySnapshot(profile_, base::BindOnce(
          &NativeSessionService::Respond, weak_.GetWeakPtr(), id));
      return;
    }
    if (method && method->starts_with("task.")) {
      RunShopTaskCommand(profile_, request,
                         base::BindOnce(&NativeSessionService::Respond,
                                        weak_.GetWeakPtr(), id));
      return;
    }
    if (method && method->starts_with("shops.")) {
      RunShopCommand(
          profile_, base::WriteJson(request).value_or("{}"),
          base::BindOnce(
              [](base::WeakPtr<NativeSessionService> self,
                 std::string operation, std::string result) {
                if (!self) {
                  return;
                }
                auto parsed =
                    base::JSONReader::Read(result, base::JSON_PARSE_RFC);
                if (!parsed || !parsed->is_dict()) {
                  self->Fail(operation, "INVALID_RESPONSE");
                  return;
                }
                self->Respond(operation, std::move(parsed->GetDict()));
              },
              weak_.GetWeakPtr(), id));
      return;
    }
    auto containers = containers::GetContainersFromPrefs(*profile_->GetPrefs());
    if (method && *method == "containers.list") {
      base::ListValue list;
      for (const auto& container : containers) {
        list.Append(base::DictValue()
                        .Set("id", container->id)
                        .Set("name", container->name));
      }
      Respond(
          id,
          base::DictValue().Set("ok", true).Set("containers", std::move(list)));
      return;
    }
    const auto* container_id = request.FindString("containerId");
    if (background_page) {
      const auto* url_text = request.FindString("url");
      GURL url(url_text ? *url_text : "");
      if (origin_.Serialize() != "https://sycm.taobao.com") {
        Fail(id, "BACKGROUND_PAGE_UNSUPPORTED");
        return;
      }
      if (!container_id || !url_text || url_text->size() > 8192 ||
          !IsPageReadUrl(url)) {
        Fail(id, "INVALID_ARGUMENT");
        return;
      }
      if (!containers::GetContainerFromPrefs(*profile_->GetPrefs(),
                                             *container_id)) {
        Fail(id, "CONTAINER_NOT_FOUND");
        return;
      }
      if (xhs_note_read) {
        if (XhsNoteId(url).empty()) {
          Fail(id, "INVALID_ARGUMENT");
          return;
        }
        const auto* shop = profile_->GetPrefs()
                               ->GetDict(containers::prefs::kShopContainers)
                               .FindDict(*container_id);
        const auto* platform = shop ? shop->FindString("platform") : nullptr;
        if (!platform || *platform != "xiaohongshu") {
          Fail(id, "XHS_CONTAINER_REQUIRED");
          return;
        }
      }
      if (alibaba_offer_read) {
        if (Alibaba1688OfferId(url).empty() || url.has_ref()) {
          Fail(id, "INVALID_ARGUMENT");
          return;
        }
        const auto* shop = profile_->GetPrefs()
                               ->GetDict(containers::prefs::kShopContainers)
                               .FindDict(*container_id);
        const auto* platform = shop ? shop->FindString("platform") : nullptr;
        const auto* home = shop ? shop->FindString("homeUrl") : nullptr;
        if (!platform || *platform != "custom" || !home ||
            url::Origin::Create(GURL(*home)) !=
                url::Origin::Create(GURL("https://www.1688.com/"))) {
          Fail(id, "1688_CONTAINER_REQUIRED");
          return;
        }
      }
      if (pages_.size() >= 2) {
        Fail(id, "BUSY");
        return;
      }
      std::string settings = "{}";
      if (pdd) {
        const auto* shop = profile_->GetPrefs()->GetDict(containers::prefs::kShopContainers).FindDict(*container_id);
        const auto* platform = shop ? shop->FindString("platform") : nullptr;
        const auto* start = request.FindString("startDate");
        const auto* end = request.FindString("endDate");
        const auto* period = request.FindString("mode");
        if (!platform || *platform != "pinduoduo" || !start || !end || !period ||
            start->size()!=10 || end->size()!=10 || *start>*end ||
            start->find_first_not_of("0123456789-")!=std::string::npos ||
            end->find_first_not_of("0123456789-")!=std::string::npos ||
            (*period!="realtime" && *period!="daily" && *period!="hourly")) {
          Fail(id,"INVALID_ARGUMENT");
          return;
        }
        settings = base::WriteJson(base::DictValue().Set("startDate",*start)
            .Set("endDate",*end).Set("mode",*period)).value_or("{}");
      }
      if (item_media) {
        const auto* title = request.FindString("searchTitle");
        const auto* shop = profile_->GetPrefs()->GetDict(containers::prefs::kShopContainers).FindDict(*container_id);
        const auto* platform = shop ? shop->FindString("platform") : nullptr;
        if (!platform || *platform != "taobao") {
          Fail(id,"CONTAINER_PLATFORM_MISMATCH");
          return;
        }
        if (GetTaobaoProductId(url).empty() || (title && title->size()>720)) {
          Fail(id,"INVALID_ARGUMENT");
          return;
        }
        settings = title ? *title : "";
      }
      if (qianniu_products) {
        const int max_pages = request.FindInt("maxPages").value_or(0);
        if (max_pages < 1 || max_pages > 40) {
          Fail(id, "INVALID_ARGUMENT");
          return;
        }
        auto fields = base::DictValue()
                          .Set("maxPages", max_pages)
                          .Set("all", request.FindBool("all").value_or(false));
        for (const auto* key : {"title", "itemIds", "sellerCode"}) {
          const auto* value = request.FindString(key);
          if (!value)
            continue;
          if (value->empty() || value->size() > 2500 ||
              value->find_first_of("\r\n\t") != std::string::npos ||
              (std::string_view(key) == "itemIds" &&
               value->find_first_not_of("0123456789,") != std::string::npos)) {
            Fail(id, "INVALID_ARGUMENT");
            return;
          }
          fields.Set(key, *value);
        }
        auto serialized = base::WriteJson(fields);
        if (!serialized) {
          Fail(id, "INVALID_ARGUMENT");
          return;
        }
        settings = std::move(*serialized);
      }
      const PageRead::Mode mode =
          item_media ? PageRead::Mode::kItemMedia
          : pdd ? PageRead::Mode::kPddOverview
          : qianniu_raw ? PageRead::Mode::kQianniuProductsRaw
          : qianniu_products ? PageRead::Mode::kQianniuProducts
          : taobao_search  ? PageRead::Mode::kTaobaoSearch
          : xhs_note_read ? PageRead::Mode::kXhsNote
          : alibaba_offer_read ? PageRead::Mode::kAlibaba1688Offer
          : *method == "media.download" ? PageRead::Mode::kDownload
                                        : PageRead::Mode::kRead;
      auto operation = std::make_unique<PageRead>(
          *container_id, std::move(url), mode,
          base::BindOnce(&NativeSessionService::PageFinished,
                         weak_.GetWeakPtr(), id),
          std::move(settings));
      auto* task = operation.get();
      pages_.emplace(id, std::move(operation));
      task->Start(profile_);
      return;
    }
#if BUILDFLAG(IS_MAC)
    if (method && method->starts_with("xhs.note.")) {
      if (origin_.Serialize() != "https://sycm.taobao.com") {
        Fail(id, "XHS_NOTE_UNSUPPORTED");
        return;
      }
      if (request.contains("fixturePort") && !SupportsSignedBusinessRoutes()) {
        Fail(id, "XHS_FIXTURE_DEV_REQUIRED");
        return;
      }
      if (!xhs_notes_)
        xhs_notes_ = std::make_unique<XhsNoteService>(profile_);
      xhs_notes_->Run(id, request, base::BindOnce(
          &NativeSessionService::Respond, weak_.GetWeakPtr(), id));
      return;
    }
#endif
    if (method && *method == "business.read") {
      const auto* operation = request.FindString("operation");
      if (operation && (operation->starts_with("sycm.report.roi-") ||
                        operation->starts_with("sycm.report.item-overall-") ||
                        operation->starts_with("sycm.report.item-tables-"))) {
        Fail(id, "UNSUPPORTED_COMMAND");
        return;
      }
      Business(id, std::move(request));
      return;
    }
    if (method && (*method == "sycm.roi.report" ||
                   *method == "sycm.item-overall.report" ||
                   *method == "sycm.item-tables.report")) {
      const auto* dataset = request.FindString("dataset");
      const bool table = *method == "sycm.item-tables.report";
      if (table && (!dataset || ItemReportDimension(*dataset).empty())) {
        Fail(id, "INVALID_ARGUMENT");
        return;
      }
      ItemReport(id, request, table ? *dataset :
                 *method == "sycm.item-overall.report" ? "item-overall" : "roi");
      return;
    }
    const auto* url_text = request.FindString("url");
    if (!method || *method != "session.get" || !container_id || !url_text) {
      Fail(id, "UNSUPPORTED_COMMAND");
      return;
    }
    bool found = false;
    for (const auto& container : containers) {
      if (container->id == *container_id) {
        found = true;
      }
    }
    if (!found) {
      Fail(id, "CONTAINER_NOT_FOUND");
      return;
    }
    GURL url(*url_text);
    if (!url.is_valid() || !url.SchemeIs("https") || url.has_username() ||
        url.has_password() || url::Origin::Create(url) != origin_) {
      Fail(id, "ORIGIN_NOT_ALLOWED");
      return;
    }
    Fetch(id, *container_id, url);
  }

  void PageFinished(std::string id, base::DictValue result) {
    if (auto* product = result.Find("productRead"))
      Redact(*product);
    if (auto* offer = result.Find("offer"))
      Redact(*offer);
    if (auto* certificate = result.Find("certificate"))
      Redact(*certificate);
    bool qianniu_raw = false;
    if (auto* pages = result.FindList("pages")) {
      for (auto& page : *pages) {
        if (auto* response = page.GetDict().Find("response")) {
          Redact(*response);
          qianniu_raw = true;
        }
      }
    }
    if (qianniu_raw)
      result.Set("qianniuRaw", true);
    Respond(id, std::move(result));
    pages_.erase(id);
  }

  void ResearchXhs(const std::string& id, std::string_view method,
                   const base::DictValue& request) {
    const auto* container = request.FindString("containerId");
    const auto* session = request.FindString("sessionId");
    if (origin_.Serialize() != "https://sycm.taobao.com" || !container ||
        !session || !base::Uuid::ParseLowercase(*session).is_valid()) {
      Fail(id,"INVALID_ARGUMENT");
      return;
    }
    if (method == "xhs.research.open") {
      std::erase_if(xhs_research_,[](const auto& item) { return !item.second->active(); });
      const auto* shop = profile_->GetPrefs()->GetDict(containers::prefs::kShopContainers).FindDict(*container);
      if (!shop || !shop->FindString("platform") || *shop->FindString("platform") != "xiaohongshu" ||
          !containers::GetContainerFromPrefs(*profile_->GetPrefs(),*container)) {
        Fail(id,"XHS_CONTAINER_REQUIRED");
        return;
      }
      if (xhs_research_.contains(*session) || xhs_research_.size() >= 2 ||
          std::ranges::any_of(xhs_research_, [&](const auto& item) { return item.second->container() == *container; })) {
        Fail(id,"BUSY");
        return;
      }
      const auto* address = request.FindString("url");
      const auto* keyword = request.FindString("keyword");
      const bool front = request.FindBool("front").value_or(false);
      if (int(!!address) + int(!!keyword) + int(front) != 1 || (address && address->size() > 4096) ||
          (keyword && (keyword->empty() || keyword->size() > 180 || keyword->find_first_of("\r\n\t") != std::string::npos))) {
        Fail(id,"INVALID_ARGUMENT");
        return;
      }
      auto url = front ? GURL("https://www.xiaohongshu.com/explore")
                       : address ? GURL(*address) : net::AppendQueryParameter(
          GURL("https://www.xiaohongshu.com/search_result?source=web_explore_feed"),"keyword",*keyword);
      if (address && XhsNoteId(url).empty()) { Fail(id,"INVALID_ARGUMENT"); return; }
      auto routing = ResolveUrlRouting(profile_,url,*container);
      if (!routing.empty() && (!routing.FindBool("available").value_or(false) ||
          !routing.FindString("containerId") || *routing.FindString("containerId") != *container)) {
        Fail(id,"URL_CONTAINER_CONFLICT");
        return;
      }
      const auto* task = request.FindString("taskId");
      const auto* card = request.FindString("cardId");
      const bool resume = request.FindBool("resumeCard").value_or(false);
      if ((request.contains("cardId") &&
           (!card || !keyword || !task || *task == *session || card->size() != 24 ||
            card->find_first_not_of("0123456789abcdef") != std::string::npos)) ||
          (resume && !card)) {
        Fail(id, "INVALID_ARGUMENT");
        return;
      }
      auto flow = CreateXhsResearchSession(*container, std::move(url),
          keyword ? *keyword : "", card ? *card : "", resume);
      if (task && !base::Uuid::ParseLowercase(*task).is_valid()) {
        Fail(id,"INVALID_ARGUMENT");
        return;
      }
      if (!flow->Start(profile_, task ? *task : "", task && *task == *session)) {
        Fail(id, task ? "TASK_STATE_CHANGED" : "XHS_CAPTURE_UNAVAILABLE");
        return;
      }
      xhs_research_.emplace(*session,std::move(flow));
      Respond(id,base::DictValue().Set("ok",true).Set("sessionId",*session).Set("containerId",*container));
      return;
    }
    auto flow = xhs_research_.find(*session);
    if (flow == xhs_research_.end() || flow->second->container() != *container) {
      Fail(id,"XHS_RESEARCH_NOT_FOUND");
      return;
    }
    if (method == "xhs.research.close") {
      xhs_research_.erase(flow);
      Respond(id,base::DictValue().Set("ok",true).Set("sessionId",*session).Set("containerId",*container));
      return;
    }
    const auto* action = request.FindString("action");
    const auto* argument = request.FindString("argument");
    constexpr auto filters = std::to_array<std::string_view>({
        "排序依据|最新", "排序依据|最多点赞", "排序依据|最多评论", "排序依据|最多收藏",
        "笔记类型|视频", "笔记类型|图文", "发布时间|一天内", "发布时间|一周内",
        "发布时间|半年内", "搜索范围|已看过", "搜索范围|未看过", "搜索范围|已关注",
        "位置距离|同城", "位置距离|附近"});
    if (method != "xhs.research.step" || !action ||
        (*action != "poll" && *action != "auth" && *action != "location" && *action != "search-next" && *action != "search-filter" &&
         *action != "note-reply" && *action != "note-next" && *action != "note-data" &&
         *action != "card-prepare" && *action != "card-open") ||
        (argument && argument->size() > 128) ||
        (*action == "search-filter" && (!argument || std::ranges::find(filters,*argument) == filters.end())) ||
        (*action == "note-reply" && (!argument || argument->empty() ||
         argument->find_first_not_of("0123456789abcdef") != std::string::npos))) {
      Fail(id,"INVALID_ARGUMENT");
      return;
    }
    flow->second->Step(*action,argument ? *argument : "",base::BindOnce(
        &NativeSessionService::XhsResearchResult,weak_.GetWeakPtr(),id,*session));
  }

  void XhsResearchResult(std::string id, std::string session, base::DictValue result) {
    auto* events = result.FindList("events");
    if (events) {
      for (auto& event : *events) {
        auto* response = event.GetDict().Find("response");
        auto* items = response ? response->GetDict().FindListByDottedPath("data.items") : nullptr;
        std::map<size_t,std::string> access_links;
        for (size_t i = 0; items && i < items->size(); ++i) {
          auto* item = (*items)[i].GetIfDict();
          const auto* note_id = item ? item->FindString("id") : nullptr;
          const auto* access = item ? item->FindString("xsec_token") : nullptr;
          if (!note_id || !access || access->empty() || access->size() > 1024 ||
              access->find_first_not_of("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_+/=-") != std::string::npos) continue;
          const GURL note("https://www.xiaohongshu.com/explore/" + *note_id);
          if (!XhsNoteId(note).empty()) {
            auto link = net::AppendQueryParameter(note,"xsec_token",*access);
            access_links.emplace(i,net::AppendQueryParameter(link,"xsec_source","pc_search").spec());
          }
        }
        if (response) Redact(*response);
        for (const auto& [index,link] : access_links) (*items)[index].GetDict().Set("accessUrl",link);
      }
    }
    if (auto* note = result.Find("note")) Redact(*note);
    result.Set("sessionId",std::move(session));
    Respond(id,std::move(result));
  }

  void ItemReport(const std::string& id, const base::DictValue& request,
                  const std::string& dataset) {
    const std::string_view dimension = ItemReportDimension(dataset);
    const bool table = !dimension.empty();
    const bool overall = dataset == "item-overall";
    const bool dated = overall || table;
    const auto* container = request.FindString("containerId");
    const auto* action = request.FindString("action");
    const auto* params = request.FindDict("params");
    if (origin_.Serialize() != "https://sycm.taobao.com" || !container ||
        !action || !params) {
      Fail(id, "INVALID_ARGUMENT");
      return;
    }
    const auto* shop = profile_->GetPrefs()
                           ->GetDict(containers::prefs::kShopContainers)
                           .FindDict(*container);
    const auto* platform = shop ? shop->FindString("platform") : nullptr;
    if (!platform || *platform != "taobao") {
      Fail(id, "TAOBAO_CONTAINER_REQUIRED");
      return;
    }
    if (requests_.size() + business_reads_.size() >= 2) {
      Fail(id, "BUSY");
      return;
    }
    std::string report_id;
    bool creating = false;
    const size_t extra_params = dated ? 1 : 0;
    if (*action == "fields" || *action == "create") {
      const auto* date_type = params->FindString("dateType");
      if (dated && (!date_type || (*date_type != "day" &&
          *date_type != "week" && *date_type != "month" &&
          *date_type != "customDaySum"))) {
        Fail(id, "INVALID_ARGUMENT");
        return;
      }
      const auto* dims = params->FindDict("dims");
      const auto* states = dims ? dims->FindList("is_online") : nullptr;
      if (!dims || (table ? !ValidItemTableFilters(*dims) :
          dims->size() != 1 || !states || states->empty() ||
          states->size() > 2 ||
          !std::all_of(states->begin(), states->end(), [](const auto& state) {
            return state.is_string() &&
                   (state.GetString() == "Y" || state.GetString() == "N");
          }))) {
        Fail(id, "INVALID_ARGUMENT");
        return;
      }
      if (*action == "create") {
        const auto* name = params->FindString("reportName");
        const auto* start = params->FindString("startDate");
        const auto* end = params->FindString("endDate");
        const auto* shops = params->FindList("shopIds");
        const auto* fields = params->FindList("indicators");
        const std::string_view prefix =
            table ? "ecom-item-table-temp-" :
            overall ? "ecom-overall-temp-" : "ecom-roi-temp-";
        if (params->size() != 7 + extra_params || !name ||
            !name->starts_with(prefix) ||
            !base::Uuid::ParseLowercase(name->substr(prefix.size())).is_valid() ||
            !start || !end || !RoiDate(*start) || !RoiDate(*end) ||
            *start > *end || !ValidRoiList(shops, 1, true) || shops->empty() ||
            !ValidRoiList(fields, 256, false) || fields->empty() ||
            !ValidRoiList(params->FindList("itemIds"), 100, true)) {
          Fail(id, "INVALID_ARGUMENT");
          return;
        }
        creating = true;
      } else if (params->size() != 1 + extra_params) {
        Fail(id, "INVALID_ARGUMENT");
        return;
      }
    } else if (*action == "delete") {
      report_id = RoiReportId(params->Find("reportId"));
      const auto found = item_reports_.find({*container, dataset, report_id});
      if (params->size() != 1 || report_id.empty() ||
          found == item_reports_.end()) {
        Fail(id, "REPORT_NOT_OWNED");
        return;
      }
    } else {
      Fail(id, "UNSUPPORTED_COMMAND");
      return;
    }
    const std::string operation =
        (table ? "sycm.report.item-tables-" :
         overall ? "sycm.report.item-overall-" : "sycm.report.roi-") + *action;
    auto effective = params->Clone();
    if (dated && *action != "delete")
      effective.Set("dataDimension", table ? dimension : std::string_view("整体"));
    auto read = CreateBusinessRead(
        profile_, *container, operation, std::move(effective), std::nullopt,
        base::BindOnce(&NativeSessionService::ItemReportFinished, weak_.GetWeakPtr(),
                       id, *container, std::move(report_id),
                       creating, dataset));
    auto* task = read.get();
    business_reads_.emplace(id, std::move(read));
    task->Start();
  }

  void ItemReportFinished(std::string id, std::string container,
                          std::string deleting, bool creating, std::string dataset,
                          base::DictValue result) {
    if (const auto* response = result.FindDict("data")) {
      const auto code = response->FindInt("code");
      if ((code == 200 || code == 0) &&
          response->FindBool("success") != false &&
          response->FindBool("ok") != false) {
        if (creating) {
          const auto* data = response->FindDict("data");
          const auto report_id = data ? RoiReportId(data->Find("id")) : "";
          if (!report_id.empty())
            item_reports_.emplace(std::move(container), dataset, report_id);
        } else if (!deleting.empty()) {
          item_reports_.erase({container, dataset, deleting});
        }
      }
    }
    BusinessFinished(std::move(id), std::move(result));
  }

  void Business(const std::string& id, base::DictValue request) {
    const auto* container = request.FindString("containerId");
    const auto* operation = request.FindString("operation");
    const auto* params = request.FindDict("params");
    if (origin_.Serialize() != "https://sycm.taobao.com" || !container ||
        !operation || !params) {
      Fail(id, "INVALID_ARGUMENT");
      return;
    }
    std::optional<base::DictValue> signed_spec;
    if (const auto* envelope = request.Find("signedRoute")) {
      if (envelope->is_dict() && !request.Find("route")) {
        signed_spec = VerifySignedBusinessRoute(*operation, envelope->GetDict(), *params);
      }
      if (!signed_spec) {
        Fail(id, "SIGNED_BUSINESS_ROUTE_REJECTED");
        return;
      }
    }
    if (const auto* route = request.Find("route");
        route && (!route->is_dict() ||
                  !MatchesBusinessReadRoute(*operation, route->GetDict()))) {
      Fail(id, "BUSINESS_ROUTE_UNSUPPORTED");
      return;
    }
    if (requests_.size() + business_reads_.size() >= 2) {
      Fail(id, "BUSY");
      return;
    }
    const bool xhs_cookie_probe =
        *operation == "xhs.search-cookie-probe" ||
        *operation == "xhs.search-v2-cookie-probe" ||
        *operation == "xhs.self-cookie-probe";
    if (*operation == "xhs.search-page" ||
        (xhs_cookie_probe && SupportsSignedBusinessRoutes())) {
      const auto* shop = profile_->GetPrefs()
                             ->GetDict(containers::prefs::kShopContainers)
                             .FindDict(*container);
      const auto* platform = shop ? shop->FindString("platform") : nullptr;
      const auto* keyword = params->FindString("keyword");
      const auto* search_id = params->FindString("search_id");
      if (!platform || *platform != "xiaohongshu") {
        Fail(id, "XHS_CONTAINER_REQUIRED");
        return;
      }
      const bool self_probe = *operation == "xhs.self-cookie-probe";
      if ((self_probe && !params->empty()) ||
          (!self_probe && (params->size() != 2 || !keyword || keyword->empty() ||
          keyword->size() > 180 || !search_id || search_id->size() != 21 ||
          search_id->find_first_not_of("0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ") !=
              std::string::npos))) {
        Fail(id, "INVALID_ARGUMENT");
        return;
      }
      StartBusinessRead(id, *container, *operation, params->Clone(), std::nullopt);
      return;
    }
    StartBusinessRead(id, *container, *operation, params->Clone(),
                      std::move(signed_spec));
  }
  void StartBusinessRead(const std::string& id,
                         std::string container,
                         std::string operation,
                         base::DictValue params,
                         std::optional<base::DictValue> signed_spec) {
    business_reads_[id] = CreateBusinessRead(
        profile_, std::move(container), std::move(operation), std::move(params),
        std::move(signed_spec),
        base::BindOnce(&NativeSessionService::BusinessFinished,
                       weak_.GetWeakPtr(), id));
    business_reads_.at(id)->Start();
  }
  void BusinessFinished(std::string id, base::DictValue result) {
    auto wrapped = base::Value(std::move(result));
    Redact(wrapped);
    Respond(id, std::move(wrapped.GetDict()));
    business_reads_.erase(id);
  }

  void Fetch(const std::string& id,
             const std::string& container_id,
             const GURL& url) {
    if (!containers::GetContainerFromPrefs(*profile_->GetPrefs(),
                                           container_id)) {
      Fail(id, "CONTAINER_NOT_FOUND");
      return;
    }
    if (requests_.size() + business_reads_.size() >= 2) {
      Fail(id, "BUSY");
      return;
    }
    auto partition_config = content::StoragePartitionConfig::Create(
        profile_, containers::kContainersStoragePartitionDomain, container_id,
        false);
    auto* partition = profile_->GetStoragePartition(partition_config);
    auto resource = std::make_unique<network::ResourceRequest>();
    resource->url = url;
    resource->method = "GET";
    resource->credentials_mode = network::mojom::CredentialsMode::kInclude;
    resource->redirect_mode = network::mojom::RedirectMode::kError;
    resource->site_for_cookies = net::SiteForCookies::FromUrl(url);
    resource->request_initiator = origin_;
    resource->referrer = origin_.GetURL();
    resource->headers.SetHeader("Accept", "application/json");
    constexpr auto annotation =
        net::DefineNetworkTrafficAnnotation("ecom_native_container_read", R"(
          semantics {
            sender: "Ecom native container CLI"
            description: "A local authenticated user requests a read using a selected container session."
            trigger: "An explicit native CLI read command."
            data: "Requested URL and the selected container's eligible site cookies."
            destination: WEBSITE
          }
          policy {
            cookies_allowed: YES
            cookies_store: "The user-selected container"
            setting: "Only enabled with an explicitly configured HTTPS origin."
            policy_exception_justification: "A local opt-in internal browser capability."
          })");
    auto loader =
        network::SimpleURLLoader::Create(std::move(resource), annotation);
    loader->SetTimeoutDuration(base::Seconds(20));
    loader->SetAllowHttpErrorResults(true);
    auto* pending = loader.get();
    if (!ManagedReadPage(profile_, id, container_id, origin_.GetURL(), true,
                         "running|session.get · 请求中")) {
      Fail(id, "TASK_OPEN_FAILED");
      return;
    }
    requests_[id] = std::move(loader);
    auto factory = partition->GetURLLoaderFactoryForBrowserProcess();
    pending->DownloadToString(
        factory.get(),
        base::BindOnce(&NativeSessionService::OnResponse, weak_.GetWeakPtr(),
                       id, container_id),
        2 * 1024 * 1024);
  }

  void OnResponse(const std::string& id,
                  const std::string& container_id,
                  std::optional<std::string> body) {
    auto loader = std::move(requests_.at(id));
    requests_.erase(id);
    int status = loader->ResponseInfo() && loader->ResponseInfo()->headers
                     ? loader->ResponseInfo()->headers->response_code()
                     : 0;
    auto json = body && status == 200 && loader->NetError() == net::OK
                    ? base::JSONReader::Read(*body, base::JSON_PARSE_RFC)
                    : std::nullopt;
    const std::string code = status == 429 ? "RATE_LIMITED"
        : status == 401 ? "AUTH_REQUIRED" : status == 403 ? "ACCESS_RESTRICTED"
        : status == 200 ? "NON_JSON_RESPONSE" : "REQUEST_FAILED";
    auto* owned = ManagedReadPage(profile_, id, container_id, origin_.GetURL(), false,
        std::string(json ? "completed|" : "waiting|") + "session.get · HTTP " + std::to_string(status));
    if (!owned || !json) {
      Respond(id, base::DictValue().Set("ok", false).Set("taskId", id)
          .Set("error", base::DictValue().Set("code", owned ? code : "TASK_STATE_CHANGED")
              .Set("executed", true).Set("httpStatus", status)));
      return;
    }
    Redact(*json);
    Respond(id, base::DictValue()
                    .Set("ok", true)
                    .Set("containerId", container_id)
                    .Set("taskId", id)
                    .Set("taskState", "completed")
                    .Set("httpStatus", status)
                    .Set("data", std::move(*json)));
  }

  raw_ptr<Profile> profile_;
  const base::FilePath folder_;
  const url::Origin origin_;
  const std::string instance_;
  const std::string auth_;
  scoped_refptr<base::SingleThreadTaskRunner> ui_;
  base::Thread io_;
  std::unique_ptr<base::FilePathWatcher> watcher_;  // Accessed on io_ only.
  std::map<std::string, std::unique_ptr<network::SimpleURLLoader>> requests_;
  std::map<std::string, std::unique_ptr<BusinessRead>> business_reads_;
  std::set<std::tuple<std::string, std::string, std::string>> item_reports_;
  base::WeakPtr<NativeSessionService> ui_weak_;
#if BUILDFLAG(IS_MAC)
  std::unique_ptr<XhsNoteService> xhs_notes_;
#endif
  std::map<std::string, std::unique_ptr<PageRead>> pages_;
  std::map<std::string, std::unique_ptr<XhsResearchSession>> xhs_research_;
  base::WeakPtrFactory<NativeSessionService> weak_{this};
};

}  // namespace

void StartNativeSessionService(Profile* profile) {
  if (profile->IsOffTheRecord()) {
    return;
  }
  const auto configured_origin =
      base::CommandLine::ForCurrentProcess()->GetSwitchValueASCII(
          "ecom-native-cli-origin");
  // Normal desktop launches expose the same fixed origin used by the verified
  // Dev configuration. Explicit overrides retain the existing validation.
  const GURL origin(configured_origin.empty() ? "https://sycm.taobao.com/"
                                               : configured_origin);
  if (!origin.is_valid() || !origin.SchemeIs("https") ||
      origin.has_username() || origin.has_password() || origin.path() != "/" ||
      origin.has_query() || origin.has_ref()) {
    return;
  }
  static base::NoDestructor<NativeSessionService> service(profile, origin);
}

}  // namespace ecom
