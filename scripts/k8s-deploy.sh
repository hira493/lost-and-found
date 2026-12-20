#!/usr/bin/env bash
# Deploys CampusFind to the Kubernetes cluster that kubectl points to.
# Used by the Jenkins "Deploy" stage and for manual deploys.
#
#   bash scripts/k8s-deploy.sh                       # deploy ghcr.io/...:latest
#   IMAGE_TAG=1a2b3c4 bash scripts/k8s-deploy.sh     # deploy one exact build
#   IMAGE_REPO=localhost:5000/campusfind IMAGE_TAG=1a2b3c4 bash scripts/k8s-deploy.sh
#                                                    # (what Jenkins does: its own registry)
set -euo pipefail

NS=campusfind
IMAGE="${IMAGE_REPO:-ghcr.io/hira493/lost-and-found}:${IMAGE_TAG:-latest}"

# 1. Namespace and the seed scripts (as a ConfigMap built from campusfind/*.js)
kubectl apply -f k8s/namespace.yaml
kubectl -n "$NS" create configmap campusfind-seed-scripts \
  --from-file=campusfind/seed.js --from-file=campusfind/add_data.js \
  --dry-run=client -o yaml | kubectl apply -f -

# 2. The admin token must already exist as a Secret (it is never stored in Git)
if ! kubectl -n "$NS" get secret campusfind-secrets >/dev/null 2>&1; then
  echo "Secret campusfind-secrets is missing. Create it once with:" >&2
  echo "  kubectl -n $NS create secret generic campusfind-secrets --from-literal=ADMIN_TOKEN=<long-random-value>" >&2
  exit 1
fi

# 3. Database, seed job, app, service and autoscaler
kubectl apply -k k8s/

# 4. Point the app at the exact image of this build -> rolling update
kubectl -n "$NS" set image deployment/campusfind-app app="$IMAGE"
kubectl -n "$NS" annotate deployment/campusfind-app \
  kubernetes.io/change-cause="deploy $IMAGE" --overwrite

# 5. Wait for the database and the new app pods; fail the pipeline if they do not become ready
kubectl -n "$NS" rollout status statefulset/mongo --timeout=180s
kubectl -n "$NS" rollout status deployment/campusfind-app --timeout=180s

kubectl -n "$NS" get pods,svc,hpa
