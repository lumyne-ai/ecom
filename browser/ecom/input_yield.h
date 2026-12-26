// Copyright 2026 Ecom Authors. MPL-2.0.
#ifndef BRAVE_BROWSER_ECOM_INPUT_YIELD_H_
#define BRAVE_BROWSER_ECOM_INPUT_YIELD_H_

#include <algorithm>
#include <cstdint>

namespace ecom {

// Monotonic milliseconds. A light event cannot shorten a stronger hold.
// Ownership is deliberately not part of this timer.
class InputYield {
 public:
  void Activity(int64_t now, bool strong) {
    until_ = std::max(until_, now + (strong ? 5000 : 3000));
    away_ = false;
    if (strong) {
      ++revision_;
    }
  }
  void Leave(int64_t now) {
    if (!away_) {
      until_ = std::min(until_, now + 500);
      away_ = true;
    }
  }
  int Remaining(int64_t now) const {
    return static_cast<int>(std::max<int64_t>(0, until_ - now));
  }
  int revision() const { return revision_; }

 private:
  int64_t until_ = 0;
  int revision_ = 0;
  bool away_ = false;
};

}  // namespace ecom
#endif  // BRAVE_BROWSER_ECOM_INPUT_YIELD_H_
