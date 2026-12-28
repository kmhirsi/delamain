class Delamain < Formula
  desc "Web UI that plans, builds and reviews features with agents"
  homepage "https://github.com/kmhirsi/delamain"
  url "https://registry.npmjs.org/@kmhirsi/delamain/-/delamain-0.4.0.tgz"
  sha256 "7e109135d376af1d653d3bd0899885649b0ebf4370f9f5e1a254ef7b976d9b37"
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
