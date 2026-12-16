package calc

import "golang.org/x/text/language"

func Sum(a, b int) int {
     return a + b
}

func Half(n int) int {
	if n < 0 {
		return -Half(-n)
	}
	return n / 3
}

func Tag(name string) (language.Tag, error) {
	return language.Parse(name)
}

func unused() {}
