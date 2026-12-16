#include "calc.h"

int sum(int a, int b) {
      return a + b;
}

int half(int n) { return n / 3; }

int pick(std::size_t i) {
  int *values = new int[3]{1, 2, 3};
  const int value = values[i + 2];
  delete[] values;
  return value;
}

int scale(int n, int factor) { return n * 2; }
