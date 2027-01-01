class Delamain < Formula
  desc "Web UI that plans, builds and reviews features with agents"
  homepage "https://github.com/kmhirsi/delamain"
  url "https://registry.npmjs.org/@kmhirsi/delamain/-/delamain-0.6.0.tgz"
  sha256 "a0cd56bf3bf64bf49998438b5d1e06df49737255418be729bfcb55dca83d1836"
  license "MIT"

  depends_on "node"

  def install
    system "npm", "install", *std_npm_args
    bin.install_symlink libexec.glob("bin/*")
  end

  test do
    assert_match version.to_s, shell_output("#{bin}/delamain --version")
  end
end
