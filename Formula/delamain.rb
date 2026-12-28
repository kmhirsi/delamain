class Delamain < Formula
  desc "Web UI that plans, builds and reviews features with agents"
  homepage "https://github.com/kmhirsi/delamain"
  url "https://registry.npmjs.org/@kmhirsi/delamain/-/delamain-0.5.0.tgz"
  sha256 "cc0a70b92a2d84cf504fa1eb95e831ae48cb25702c292aa554222a811d77803c"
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
