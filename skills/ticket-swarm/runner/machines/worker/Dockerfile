FROM node:22-trixie
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssh-server procps python3 ca-certificates wget iptables sudo \
 && wget -qO /tmp/chrome.deb "https://dl.google.com/linux/direct/google-chrome-stable_current_$(dpkg --print-architecture).deb" \
 && apt-get install -y --no-install-recommends /tmp/chrome.deb \
 && rm -rf /tmp/chrome.deb /var/lib/apt/lists/* \
 && useradd -m -s /bin/bash worker \
 && corepack enable \
 && wget -qO /usr/local/bin/mise "https://github.com/jdx/mise/releases/download/v2026.12.17/mise-v2026.12.17-linux-$(dpkg --print-architecture | sed 's/amd64/x64/')" \
 && chmod 755 /usr/local/bin/mise \
 && echo 'worker ALL=(root) NOPASSWD: /opt/worker/packages.sh' > /etc/sudoers.d/worker \
 && chmod 440 /etc/sudoers.d/worker \
 && mkdir -p /run/sshd /work \
 && printf 'PasswordAuthentication no\nPermitRootLogin no\nAllowUsers worker\nHostKey /etc/ssh/worker/host\nAllowAgentForwarding no\nAllowTcpForwarding no\nX11Forwarding no\nMaxSessions 64\nMaxStartups 64\nClientAliveInterval 10\nClientAliveCountMax 3\n' > /etc/ssh/sshd_config.d/worker.conf
COPY entry.sh packages.sh /opt/worker/
RUN chmod 755 /opt/worker/entry.sh /opt/worker/packages.sh
VOLUME /work /etc/ssh/worker
CMD ["/opt/worker/entry.sh"]
