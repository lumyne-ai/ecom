// Copyright 2026 The Ecom Authors. All rights reserved.
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. https://mozilla.org/MPL/2.0/

#include "brave/browser/ecom/qianniu_products_response.h"

#include <optional>

#include "base/json/json_reader.h"
#include "base/json/json_writer.h"
#include "base/strings/string_number_conversions.h"
#include "url/gurl.h"

namespace ecom {

QianniuProductsResponse::QianniuProductsResponse(bool filtered) : filtered_(filtered) {}

QianniuProductsResponse::~QianniuProductsResponse() = default;

bool QianniuProductsResponse::AddResponses(base::DictValue& result) {
  auto* pages = result.FindList("pages");
  const auto total = result.FindIntByDottedPath("pagination.total");
  if (!pages || !total)
    return false;
  std::vector<Response*> matches;
  for (auto& page : *pages) {
    const auto number = page.GetDict().FindInt("page");
    const auto* items = page.GetDict().FindList("items");
    if (!number || !items)
      return false;
    Response* match = Match(*number, *total, *items);
    if (!match)
      return false;
    matches.push_back(match);
  }
  for (size_t i = 0; i < matches.size(); ++i)
    (*pages)[i].GetDict().Set("response", std::move(matches[i]->data));
  return true;
}

void QianniuProductsResponse::Consume(const base::DictValue& batch) {
  if (batch.FindBool("overflow").value_or(false))
    oversized_ = true;
  const auto* events = batch.FindList("events");
  if (!events)
    return;
  for (const auto& entry : *events) {
    const auto* event = entry.GetIfDict();
    const auto* address = event ? event->FindString("url") : nullptr;
    if (!address || event->FindInt("status") != 200)
      continue;
    const GURL url(*address);
    if (!url.SchemeIs("https") || url.host() != "h5api.m.taobao.com" ||
        url.has_username() || url.has_password() || url.has_port())
      continue;
    const auto path = url.path();
    const bool render = path == "/h5/mtop.taobao.sell.pc.manage.render/1.0/" ||
                        path == "/h5/mtop.tmall.sell.pc.manage.render/1.0/";
    if ((render && filtered_) ||
        (!render && path != "/h5/mtop.taobao.sell.pc.manage.async/1.0/" &&
         path != "/h5/mtop.tmall.sell.pc.manage.async/1.0/"))
      continue;
    Record(Request{kApiOrigin + std::string(path), render}, *event);
  }
}

void QianniuProductsResponse::Record(const Request& request, const base::DictValue& reply) {
  const auto* payload = reply.FindString("body");
  if (!payload)
    return;
  if (payload->size() > kMaxPageBytes) {
    oversized_ = true;
    return;
  }
  auto envelope = base::JSONReader::ReadDict(*payload, base::JSON_PARSE_RFC);
  auto* data = envelope ? envelope->FindDict("data") : nullptr;
  const auto* ret = envelope ? envelope->FindList("ret") : nullptr;
  if (!data || !ret || ret->empty() || !(*ret)[0].is_string() ||
      !(*ret)[0].GetString().starts_with("SUCCESS"))
    return;
  const auto* result_text = data->FindString("result");
  auto parsed = result_text
      ? base::JSONReader::ReadDict(*result_text, base::JSON_PARSE_RFC)
      : std::nullopt;
  auto* result = parsed ? &*parsed : data->FindDict("result");
  if (!result || !result->FindBool("success").value_or(false))
    return;
  const auto* table = result->FindDictByDottedPath("data.table");
  const auto* pagination = result->FindDictByDottedPath("data.pagination");
  if (request.render) {
    if (const auto* sections = result->FindList("data")) {
      for (const auto& section : *sections) {
        const auto* object = section.GetIfDict();
        const auto* name = object ? object->FindString("name") : nullptr;
        if (name && *name == "table")
          table = object;
        if (name && *name == "pagination")
          pagination = object;
      }
    }
  }
  const auto page = pagination ? pagination->FindInt("current") : std::nullopt;
  const auto total = pagination ? pagination->FindInt("total") : std::nullopt;
  const auto* rows = table ? table->FindList("dataSource") : nullptr;
  if (!page || *page < 1 || *page > 40 || (request.render && *page != 1) ||
      !total || *total < 0 || !rows || rows->size() > 20)
    return;
  std::vector<std::string> ids;
  for (const auto& row : *rows) {
    const auto* object = row.GetIfDict();
    if (!object)
      return;
    if (const auto* id = object->FindString("itemId")) {
      ids.push_back(*id);
    } else if (const auto numeric_id = object->FindDouble("itemId")) {
      ids.push_back(base::NumberToString(*numeric_id));
    } else {
      return;
    }
  }
  const auto key = std::make_pair(*page, request.render);
  const auto previous = responses_.find(key);
  const size_t old_size =
      previous == responses_.end() ? 0 : previous->second.bytes;
  if (size_ - old_size + payload->size() > kMaxResponseBytes - 1024 * 1024) {
    oversized_ = true;
    return;
  }
  size_ = size_ - old_size + payload->size();
  if (parsed)
    data->Set("result", std::move(*parsed));
  responses_.insert_or_assign(key, Response{
      base::DictValue().Set("endpoint", request.endpoint)
          .Set("httpStatus", 200)
          .Set("body", std::move(*envelope)),
      *total, payload->size(), std::move(ids)});
}

QianniuProductsResponse::Response* QianniuProductsResponse::Match(int page, int total, const base::ListValue& items) {
  for (bool render : {false, true}) {
    auto it = responses_.find({page, render});
    if (it == responses_.end() || it->second.total != total ||
        it->second.ids.size() != items.size())
      continue;
    size_t i = 0;
    for (const auto& item : items) {
      const auto* id = item.GetDict().FindString("itemId");
      if (!id || *id != it->second.ids[i])
        break;
      ++i;
    }
    if (i == items.size())
      return &it->second;
  }
  return nullptr;
}

}  // namespace ecom
