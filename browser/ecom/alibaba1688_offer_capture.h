// Copyright 2026 The Ecom Authors. All rights reserved.
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. https://mozilla.org/MPL/2.0/
#ifndef BRAVE_BROWSER_ECOM_ALIBABA1688_OFFER_CAPTURE_H_
#define BRAVE_BROWSER_ECOM_ALIBABA1688_OFFER_CAPTURE_H_

#include <cstdint>
#include <string>

#include "base/containers/span.h"
#include "base/functional/callback.h"
#include "base/memory/scoped_refptr.h"
#include "base/values.h"
#include "content/public/browser/devtools_agent_host_client.h"

class GURL;

namespace content {
class WebContents;
}

namespace ecom {

std::string Alibaba1688OfferId(const GURL& url);

// Browser-owned protocol client for one hidden offer page. Commands and the
// extraction script are fixed here; the CLI supplies only the offer URL.
class Alibaba1688OfferCapture final : public content::DevToolsAgentHostClient {
 public:
  using Reply = base::OnceCallback<void(base::DictValue)>;

  explicit Alibaba1688OfferCapture(std::string id);
  ~Alibaba1688OfferCapture() override;

  bool Start(content::WebContents* contents);
  bool Evaluate(Reply reply);
  bool certificate_ready() const;
  bool certificate_pending() const;
  base::DictValue TakeCertificate();

 private:
  static constexpr int kBodyLimit = 1024 * 1024;

  bool IsTrusted() override;
  bool MayReadLocalFiles() override;
  bool MayWriteLocalFiles() override;
  bool AllowUnsafeOperations() override;
  void AgentHostClosed(content::DevToolsAgentHost*) override;
  void DispatchProtocolMessage(content::DevToolsAgentHost*,
                               base::span<const uint8_t>) override;

  void Send(int id, const char* method, base::DictValue params);
  bool MatchesId(const base::Value* value) const;
  bool IsCertificateRequest(const base::DictValue& event) const;
  void RecordCertificate(const base::DictValue& event);

  const std::string id_;
  scoped_refptr<content::DevToolsAgentHost> host_;
  Reply evaluation_;
  int sequence_ = 0;
  int evaluation_id_ = 0;
  int body_id_ = 0;
  std::string request_id_;
  base::DictValue certificate_;
};

}  // namespace ecom

#endif  // BRAVE_BROWSER_ECOM_ALIBABA1688_OFFER_CAPTURE_H_
