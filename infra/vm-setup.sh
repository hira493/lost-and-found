#!/usr/bin/env bash
# Runs once on the new Ubuntu VM (passed as cloud-init custom data by azure-create-vm.sh).
# Can also be run by hand:  sudo bash infra/vm-setup.sh
# Installs: Docker, k3s (lightweight Kubernetes with metrics-server and a load balancer),
#           Helm, Jenkins. Each tool runs as its own user, not as root.
set -euxo pipefail
export DEBIAN_FRONTEND=noninteractive

apt-get update
apt-get install -y ca-certificates curl git openjdk-21-jre-headless fontconfig ufw

# --- Docker (official convenience script) ---
curl -fsSL https://get.docker.com | sh

# --- k3s: single-node Kubernetes. Traefik is not needed (the app uses a LoadBalancer Service) ---
curl -sfL https://get.k3s.io | INSTALL_K3S_EXEC="--disable traefik" sh -

# --- Private image registry for Jenkins builds (listens on the VM only, not public) ---
docker run -d --restart=always --name registry -p 127.0.0.1:5000:5000 -v registry-data:/var/lib/registry registry:2
mkdir -p /etc/rancher/k3s
cat > /etc/rancher/k3s/registries.yaml <<'REG'
mirrors:
  "localhost:5000":
    endpoint:
      - "http://localhost:5000"
REG
systemctl restart k3s

# --- Helm (for Prometheus + Grafana) ---
curl -fsSL https://raw.githubusercontent.com/helm/helm/main/scripts/get-helm-3 | bash

# --- Jenkins (official apt repository) ---
curl -fsSL https://pkg.jenkins.io/debian-stable/jenkins.io-2026.key -o /usr/share/keyrings/jenkins-keyring.asc
echo "deb [signed-by=/usr/share/keyrings/jenkins-keyring.asc] https://pkg.jenkins.io/debian-stable binary/" \
  > /etc/apt/sources.list.d/jenkins.list
apt-get update
apt-get install -y jenkins

# --- Least privilege ---
# The "jenkins" service user may use Docker and has its own copy of the cluster config
# (readable only by jenkins). It is not given sudo.
usermod -aG docker jenkins
install -d -o jenkins -g jenkins -m 700 /var/lib/jenkins/.kube
cp /etc/rancher/k3s/k3s.yaml /var/lib/jenkins/.kube/config
chown jenkins:jenkins /var/lib/jenkins/.kube/config
chmod 600 /var/lib/jenkins/.kube/config
# k3s's kubectl reads /etc/rancher/k3s/k3s.yaml (root only) unless KUBECONFIG is set
install -d /etc/systemd/system/jenkins.service.d
printf '[Service]\nEnvironment="KUBECONFIG=/var/lib/jenkins/.kube/config"\n' > /etc/systemd/system/jenkins.service.d/kubeconfig.conf
systemctl daemon-reload
systemctl restart jenkins

# The VM admin user can also use kubectl without sudo
ADMIN_HOME=$(getent passwd 1000 | cut -d: -f6 || true)
if [ -n "$ADMIN_HOME" ]; then
  install -d -m 700 "$ADMIN_HOME/.kube"
  cp /etc/rancher/k3s/k3s.yaml "$ADMIN_HOME/.kube/config"
  chown -R 1000:1000 "$ADMIN_HOME/.kube"; chmod 600 "$ADMIN_HOME/.kube/config"
  echo 'export KUBECONFIG=$HOME/.kube/config' >> "$ADMIN_HOME/.bashrc"
fi

# --- SSH: keys only, no root login ---
sed -i 's/^#\?PasswordAuthentication.*/PasswordAuthentication no/' /etc/ssh/sshd_config
sed -i 's/^#\?PermitRootLogin.*/PermitRootLogin no/' /etc/ssh/sshd_config
systemctl reload ssh || systemctl reload sshd

# --- Jenkins configuration as code: plugins, admin user and the pipeline job ---
git clone --depth 1 https://github.com/hira493/lost-and-found.git /opt/campusfind-setup
bash /opt/campusfind-setup/infra/jenkins/setup-jenkins.sh

echo "Setup finished."
