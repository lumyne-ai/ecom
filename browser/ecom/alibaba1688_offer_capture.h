// Copyright 2026 The Ecom Authors. All rights reserved.
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. https://mozilla.org/MPL/2.0/
#ifndef BRAVE_BROWSER_ECOM_ALIBABA1688_OFFER_CAPTURE_H_
#define BRAVE_BROWSER_ECOM_ALIBABA1688_OFFER_CAPTURE_H_

#include <memory>
#include <string>

#include "base/functional/callback.h"
#include "base/values.h"

class GURL;

namespace content {
class WebContents;
}

#include "brave/browser/ecom/native_read.h"
#include "base/memory/weak_ptr.h"

namespace ecom {
std::string Alibaba1688OfferId(const GURL& url);
class Alibaba1688OfferCapture final {
 public:
  using Reply = base::OnceCallback<void(base::DictValue)>;

  explicit Alibaba1688OfferCapture(std::string id);
  ~Alibaba1688OfferCapture();

  bool Start(content::WebContents* contents);
  bool Evaluate(Reply reply);
  bool certificate_ready() const;
  bool certificate_pending() const;
  base::DictValue TakeCertificate();

 private:
  static constexpr int kBodyLimit = 1024 * 1024;

  void OnRead(Reply reply, base::Value result);
  bool MatchesId(const base::Value* value) const;
  bool IsCertificateRequest(const base::DictValue& event) const;
  void RecordCertificate(const base::DictValue& event);

  const std::string id_;
  std::unique_ptr<NativeRead> reader_;
  bool pending_ = false;
  base::DictValue certificate_;
  base::WeakPtrFactory<Alibaba1688OfferCapture> weak_{this};
};

}  // namespace ecom

#endif  // BRAVE_BROWSER_ECOM_ALIBABA1688_OFFER_CAPTURE_H_
