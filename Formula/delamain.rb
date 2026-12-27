class Delamain < Formula
  desc "Web UI that plans, builds and reviews features with agents"
  homepage "https://github.com/kmhirsi/delamain"
  url "https://registry.npmjs.org/@kmhirsi/delamain/-/delamain-0.2.1.tgz"
  sha256 "59bd44c718bd8ffd1002888b8e7f77bce9f61249d0d1f11fbb15cdddf069607b"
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
