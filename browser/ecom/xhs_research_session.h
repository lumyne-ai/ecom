// Copyright 2026 The Ecom Authors. All rights reserved.
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. https://mozilla.org/MPL/2.0/
#ifndef BRAVE_BROWSER_ECOM_XHS_RESEARCH_SESSION_H_
#define BRAVE_BROWSER_ECOM_XHS_RESEARCH_SESSION_H_

#include <memory>
#include <string>
#include <string_view>

#include "base/functional/callback_forward.h"
#include "base/values.h"

class GURL;
class Profile;

namespace ecom {

class XhsResearchSession {
 public:
  using Reply = base::OnceCallback<void(base::DictValue)>;
  virtual ~XhsResearchSession();
  virtual bool Start(Profile* profile, std::string task_id, bool create) = 0;
  virtual bool active() const = 0;
  virtual const std::string& container() const = 0;
  virtual void Step(std::string_view action, const std::string& argument, Reply reply) = 0;
};

std::unique_ptr<XhsResearchSession> CreateXhsResearchSession(
    std::string container, GURL url, std::string keyword,
    std::string card_id = {}, bool resume_card = false);

}  // namespace ecom

#endif  // BRAVE_BROWSER_ECOM_XHS_RESEARCH_SESSION_H_
