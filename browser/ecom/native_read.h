// Copyright 2026 The Ecom Authors. All rights reserved.
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. https://mozilla.org/MPL/2.0/
#ifndef BRAVE_BROWSER_ECOM_NATIVE_READ_H_
#define BRAVE_BROWSER_ECOM_NATIVE_READ_H_

#include <string>
#include "base/values.h"
#include "brave/components/script_injector/common/mojom/script_injector.mojom.h"
#include "content/public/browser/web_contents_observer.h"
#include "mojo/public/cpp/bindings/associated_remote.h"

namespace ecom {

// Owned by a single hidden task. Only compiled browser scripts are accepted.
class NativeRead final : public content::WebContentsObserver {
 public:
  explicit NativeRead(content::WebContents* page);
  ~NativeRead() override;
  void Read(std::string expression, base::OnceCallback<void(base::Value)> done);

 private:
  void ReadyToCommitNavigation(content::NavigationHandle* handle) override;
  mojo::AssociatedRemote<script_injector::mojom::ScriptInjector> injector_;
};

}  // namespace ecom
#endif
