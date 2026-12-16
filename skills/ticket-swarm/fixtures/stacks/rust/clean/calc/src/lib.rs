pub fn sum(a: i32, b: i32) -> i32 {
    a + b
}

pub fn half(n: i32) -> i32 {
    n / 2
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sum_covered() {
        assert_eq!(sum(2, 3), 5, "sum(2, 3) is {}, wrongly", sum(2, 3));
    }

    #[test]
    fn half_covered() {
        assert_eq!(half(7), 3, "half(7) is {}, wrongly", half(7));
    }
}
