class Delamain < Formula
  desc "Web UI that plans, builds and reviews features with agents"
  homepage "https://github.com/kmhirsi/delamain"
  url "https://registry.npmjs.org/@kmhirsi/delamain/-/delamain-0.6.2.tgz"
  sha256 "1624de7c3de272c0202e8bc7e1c06ad8d83b068ff88adba0ff4fdaf317f1e3bf"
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
