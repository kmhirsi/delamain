FROM node:22-bookworm
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssh-server procps python3 ca-certificates wget iptables \
 && wget -qO /tmp/chrome.deb "https://dl.google.com/linux/direct/google-chrome-stable_current_$(dpkg --print-architecture).deb" \
 && apt-get install -y --no-install-recommends /tmp/chrome.deb \
 && rm -rf /tmp/chrome.deb /var/lib/apt/lists/* \
 && useradd -m -s /bin/bash worker \
 && mkdir -p /run/sshd /work \
 && printf 'PasswordAuthentication no\nPermitRootLogin no\nAllowUsers worker\nHostKey /etc/ssh/worker/host\nAllowAgentForwarding no\nAllowTcpForwarding no\nX11Forwarding no\nMaxSessions 64\nMaxStartups 64\nClientAliveInterval 10\nClientAliveCountMax 3\n' > /etc/ssh/sshd_config.d/worker.conf
COPY entry.sh /opt/worker/entry.sh
RUN chmod 755 /opt/worker/entry.sh
VOLUME /work /etc/ssh/worker
CMD ["/opt/worker/entry.sh"]
