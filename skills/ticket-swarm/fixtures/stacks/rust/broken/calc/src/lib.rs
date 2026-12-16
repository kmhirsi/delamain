use smallvec::SmallVec;

pub fn sum(a: i32, b: i32) -> i32 {
      a + b
}

pub fn half(n: i32) -> i32 {
    return n / 3;
}

pub fn pair(a: i32, b: i32) -> Vec<i32> {
    let mut v: SmallVec<[i32; 2]> = SmallVec::new();
    v.push(a);
    v.push(b);
    v.into_vec()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sum_covered() {
        assert_eq!(sum(2, 3), 5, "sum(2, 3) is {}, wrongly", sum(2, 3));
    }

    #[test]
    fn half() {
        assert_eq!(super::half(7), 3, "half(7) is {}, wrongly", super::half(7));
    }
}
