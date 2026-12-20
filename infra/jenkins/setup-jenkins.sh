#!/usr/bin/env bash
# Configures Jenkins on the VM from code (run once with sudo, after vm-setup.sh):
#   sudo bash infra/jenkins/setup-jenkins.sh
# Installs the plugins from plugins.txt, loads jenkins.yaml (admin user + pipeline job)
# and skips the setup wizard. The admin password is generated here and kept in
# /etc/jenkins-admin.env (readable by root only).
set -euo pipefail
cd "$(dirname "$0")"

PUBLIC_IP=$(curl -s -H Metadata:true "http://169.254.169.254/metadata/instance/network/interface/0/ipv4/ipAddress/0/publicIpAddress?api-version=2021-02-01&format=text" || true)

# 1. Plugins (official Jenkins plugin installation manager)
JPM_URL=$(curl -s https://api.github.com/repos/jenkinsci/plugin-installation-manager-tool/releases/latest \
          | grep -o 'https://[^"]*jenkins-plugin-manager-[^"]*\.jar' | head -1)
curl -fsSL "$JPM_URL" -o /opt/jenkins-plugin-manager.jar
systemctl stop jenkins || true
java -jar /opt/jenkins-plugin-manager.jar --war /usr/share/java/jenkins.war \
  --plugin-download-directory /var/lib/jenkins/plugins --plugin-file plugins.txt
chown -R jenkins:jenkins /var/lib/jenkins/plugins

# 2. Configuration as Code file
install -d -o jenkins -g jenkins /var/lib/jenkins/casc
install -o jenkins -g jenkins -m 640 jenkins.yaml /var/lib/jenkins/casc/jenkins.yaml

# 3. Admin password (generated once, never stored in Git)
if [ ! -f /etc/jenkins-admin.env ]; then
  umask 077
  echo "JENKINS_ADMIN_PASSWORD=$(openssl rand -base64 18 | tr -d '/+=')" > /etc/jenkins-admin.env
fi

# 4. Start Jenkins with the config, without the setup wizard
cat > /etc/systemd/system/jenkins.service.d/casc.conf <<CONF
[Service]
EnvironmentFile=/etc/jenkins-admin.env
Environment="CASC_JENKINS_CONFIG=/var/lib/jenkins/casc/jenkins.yaml"
Environment="JENKINS_URL=http://${PUBLIC_IP:-localhost}:8080/"
Environment="JAVA_OPTS=-Djava.awt.headless=true -Djenkins.install.runSetupWizard=false"
CONF
systemctl daemon-reload
systemctl restart jenkins
echo "Jenkins: http://${PUBLIC_IP:-<vm-ip>}:8080  user: admin  (password: sudo cat /etc/jenkins-admin.env)"
