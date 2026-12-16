#include "calc.h"

#include <gtest/gtest.h>

TEST(Calc, SumCovered) {
  EXPECT_EQ(sum(2, 3), 5) << "sum(2, 3) is " << sum(2, 3) << ", wrongly";
}

TEST(Calc, HalfCovered) {
  EXPECT_EQ(half(7), 3) << "half(7) is " << half(7) << ", wrongly";
}

TEST(Calc, PickCovered) { EXPECT_GE(pick(1), 0); }
