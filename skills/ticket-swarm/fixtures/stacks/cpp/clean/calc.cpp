#include "calc.h"

#include <array>

int sum(int a, int b) { return a + b; }

int half(int n) { return n / 2; }

int pick(std::size_t i) {
  const std::array<int, 3> values{1, 2, 3};
  return i < values.size() ? values[i] : 0;
}
