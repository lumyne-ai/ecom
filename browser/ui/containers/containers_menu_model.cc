// Copyright (c) 2025 The Brave Authors. All rights reserved.
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this file,
// You can obtain one at https://mozilla.org/MPL/2.0/.

#include "brave/browser/ui/containers/containers_menu_model.h"

#include <algorithm>
#include <utility>
#include <vector>

#include "base/strings/utf_string_conversions.h"
#include "brave/app/brave_command_ids.h"
#include "brave/components/containers/core/browser/containers_service.h"
#include "brave/browser/ui/containers/container_model.h"
#include "brave/grit/brave_generated_resources.h"
#include "chrome/browser/ui/chrome_pages.h"
#include "chrome/grit/generated_resources.h"

#if BUILDFLAG(IS_MAC)
#include "ui/gfx/image/image_skia.h"
#endif

#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
#include "brave/browser/ecom/shop_manager_ui.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#endif

namespace containers {
namespace {
// Menu-local IDs outside the global browser command range.
constexpr int kGroupStart = 100000;
constexpr int kExtraAccountStart = 200000;
constexpr int kReservedAccounts =
    IDC_OPEN_IN_CONTAINER_END - IDC_OPEN_IN_CONTAINER_START;
}  // namespace

ContainersMenuModel::ContainersMenuModel(Delegate& delegate,
                                         const ContainersService& service)
    : ui::SimpleMenuModel(this),
      delegate_(delegate),
      current_container_ids_(delegate_->GetCurrentContainerIds()),
      items_(GetContainerModels(service,
                                current_container_ids_,
                                delegate_->GetScaleFactor())) {
  BuildMenuItems(service.GetShopGroups());
}

ContainersMenuModel::ContainersMenuModel(Delegate& delegate,
                                         std::vector<ContainerModel> items)
    : ui::SimpleMenuModel(this),
      delegate_(delegate),
      current_container_ids_(delegate_->GetCurrentContainerIds()),
      items_(std::move(items)) {
  BuildMenuItems(base::ListValue());
}

ContainersMenuModel::~ContainersMenuModel() {
  // Release the non-owning submenu references before their models.
  Clear();
}

void ContainersMenuModel::BuildMenuItems(const base::ListValue& groups) {
  AddCheckItemWithStringId(IDC_OPEN_IN_CONTAINER_NO_CONTAINER,
                           IDS_CXMENU_NO_CONTAINER);

  // Each occurrence of an account uses the same command and checked state.
  auto add_group = [&](const std::u16string& label,
                       const base::ListValue* members) {
    auto menu = std::make_unique<ui::SimpleMenuModel>(this);
    for (size_t i = 0; i < items_.size(); ++i) {
      const auto& item = items_[i];
      if (members && !members->contains(item.id())) {
        continue;
      }
      menu->AddCheckItem(ItemIndexToCommandId(i), base::UTF8ToUTF16(item.name()));
#if BUILDFLAG(IS_MAC)
      menu->SetIcon(menu->GetItemCount() - 1, ui::ImageModel::FromImageSkia(
          item.icon().Rasterize(/*color_provider=*/nullptr)));
#else
      menu->SetIcon(menu->GetItemCount() - 1, item.icon());
#endif
    }
    // Submenu headers are local to this model and never dispatch an account.
    AddSubMenu(kGroupStart + submenus_.size(), label, menu.get());
    submenus_.push_back(std::move(menu));
  };
  add_group(u"全部账号", nullptr);
  base::ListValue ungrouped;
  for (const auto& item : items_) {
    if (std::ranges::none_of(groups, [&](const base::Value& entry) {
          const auto* group = entry.GetIfDict();
          const auto* members = group ? group->FindList("members") : nullptr;
          return members && members->contains(item.id());
        })) {
      ungrouped.Append(item.id());
    }
  }
  add_group(u"未分类", &ungrouped);
  for (const auto& entry : groups) {
    const auto* group = entry.GetIfDict();
    const auto* name = group ? group->FindString("name") : nullptr;
    const auto* members = group ? group->FindList("members") : nullptr;
    if (name && members) {
      add_group(base::UTF8ToUTF16(*name), members);
    }
  }

  // 3. Add a separator.
  AddSeparator(ui::NORMAL_SEPARATOR);

  // 4. Add an item to create a new temporary container.
  AddItemWithStringId(IDC_NEW_TEMPORARY_CONTAINER,
                      IDS_CXMENU_NEW_TEMPORARY_CONTAINER);
  // 5. Add an item to open settings page.
  AddItemWithStringId(IDC_OPEN_CONTAINERS_SETTING,
                      IDS_CXMENU_OPEN_CONTAINERS_SETTINGS);
}

void ContainersMenuModel::ExecuteCommand(int command_id, int event_flags) {
  if (command_id == IDC_OPEN_IN_CONTAINER_START) {
    // "No container" is selected.
    delegate_->OnNoContainerSelected();
    return;
  }

  if (command_id == IDC_NEW_TEMPORARY_CONTAINER) {
    delegate_->OnNewTemporaryContainerSelected();
    return;
  }

  if (command_id == IDC_OPEN_CONTAINERS_SETTING) {
    // Open the containers settings page
    OpenContainerSettingsPage();
    return;
  }

  if (!IsAccountCommand(command_id)) {
    return;
  }
  // Set the selected container ID.
  ContainerSelected(command_id);
}

void ContainersMenuModel::OpenContainerSettingsPage() {
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
  if (auto* browser = delegate_->GetBrowserToOpenSettings()) {
    ecom::OpenShopManager(browser->GetProfile());
  }
#else
  chrome::ShowSettingsSubPage(delegate_->GetBrowserToOpenSettings(),
                              "braveContent");
#endif
}

void ContainersMenuModel::ContainerSelected(int command_id) {
  delegate_->OnContainerSelected(
      items_[CommandIdToItemIndex(command_id)].container());
}

bool ContainersMenuModel::IsCommandIdChecked(int command_id) const {
  if (command_id == IDC_OPEN_IN_CONTAINER_START) {
    // IDC_OPEN_IN_CONTAINER_START is the command ID for the "No container"
    return current_container_ids_.empty();
  }

  return IsAccountCommand(command_id) &&
         current_container_ids_.contains(items_[CommandIdToItemIndex(command_id)].id());
}

bool ContainersMenuModel::IsCommandIdEnabled(int command_id) const {
  if (command_id >= kGroupStart && command_id < kExtraAccountStart) {
    size_t index = command_id - kGroupStart;
    return index < submenus_.size() && submenus_[index]->GetItemCount() > 0;
  }
  return true;
}

bool ContainersMenuModel::IsAccountCommand(int command_id) const {
  return (command_id > IDC_OPEN_IN_CONTAINER_START &&
          command_id <= IDC_OPEN_IN_CONTAINER_END) ||
         command_id >= kExtraAccountStart;
}

int ContainersMenuModel::CommandIdToItemIndex(int command_id) const {
  const int item_index = command_id >= kExtraAccountStart
                             ? command_id - kExtraAccountStart + kReservedAccounts
                             : command_id - IDC_OPEN_IN_CONTAINER_START - 1;
  CHECK(item_index >= 0 && item_index < static_cast<int>(items_.size()))
      << "Command ID " << command_id
      << " is out of range for the current menu model.";
  return item_index;
}

int ContainersMenuModel::ItemIndexToCommandId(int item_index) const {
  CHECK(item_index >= 0 && item_index < static_cast<int>(items_.size()))
      << "Item index " << item_index
      << " is out of range for the current menu model.";
  if (item_index >= kReservedAccounts) {
    return kExtraAccountStart + item_index - kReservedAccounts;
  }
  return item_index + IDC_OPEN_IN_CONTAINER_START + 1;
}

}  // namespace containers
