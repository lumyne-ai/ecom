// Copyright 2026 Ecom Authors. MPL-2.0.
#include "../../browser/ecom/input_yield.h"
#include <cassert>

int main() {
  ecom::InputYield page, other;
  page.Activity(100, false);
  assert(page.Remaining(100) == 3000 && !other.Remaining(100));
  page.Activity(3000, false);
  assert(page.Remaining(5999) == 1 && page.Remaining(6000) == 0);
  page.Activity(7000, true);
  page.Activity(7100, false);
  assert(page.Remaining(7100) == 4900 && page.revision() == 1);
  page.Leave(7200);
  page.Leave(7350);
  assert(page.Remaining(7699) == 1 && page.Remaining(7700) == 0);
  page.Activity(7800, true);
  assert(page.Remaining(12799) == 1 && page.Remaining(12800) == 0);
  other.Activity(100, true, 1100, 2200, false);
  assert(other.Remaining(101) == 2199 && other.revision() == 0);
  other.Leave(110, 200);
  assert(other.Remaining(310) == 0);
}
