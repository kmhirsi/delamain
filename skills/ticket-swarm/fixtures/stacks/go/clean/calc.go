package calc

func Sum(a, b int) int {
	return a + b
}

func Half(n int) int {
	if n < 0 {
		return -Half(-n)
	}
	return n / 2
}
