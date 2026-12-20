#!/usr/bin/env bash
# Installs Prometheus + Grafana on the cluster with Helm (run on the VM).
#   bash monitoring/install-monitoring.sh
# Grafana: http://<vm-ip>:30300  user "admin", password printed at the end.
set -euo pipefail

NS=monitoring
kubectl create namespace "$NS" --dry-run=client -o yaml | kubectl apply -f -

# Grafana admin password: generated on the cluster, never written to Git
if ! kubectl -n "$NS" get secret grafana-admin >/dev/null 2>&1; then
  kubectl -n "$NS" create secret generic grafana-admin \
    --from-literal=admin-user=admin \
    --from-literal=admin-password="$(openssl rand -base64 18)"
fi

helm repo add prometheus-community https://prometheus-community.github.io/helm-charts
helm repo update
helm upgrade --install monitoring prometheus-community/kube-prometheus-stack \
  --namespace "$NS" -f monitoring/values.yaml --wait --timeout 10m

# CampusFind dashboard (requests, memory, CPU and pod count)
kubectl apply -f monitoring/campusfind-dashboard.yaml

echo "Grafana: http://<vm-public-ip>:30300   user: admin"
echo -n "password: "
kubectl -n "$NS" get secret grafana-admin -o jsonpath='{.data.admin-password}' | base64 -d; echo
