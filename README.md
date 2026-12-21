# Lost and Found

A small community lost-and-found board built with Node.js, MongoDB, and browser-native JavaScript. Users can post lost or found item reports, attach a photo, and submit a claim on an open found item. Administrators can review reports and claims and update item status.
## Project Overview

Lost and Found is a web-based platform designed to help people report and recover lost belongings. It provides a central place where users can browse reported items, submit lost or found reports, and make claims on found belongings.

### Key Features

- **Lost Item Reporting:** Users can submit details about items they have lost.
- **Found Item Reporting:** Users can publish information about belongings they have found.
- **Photo Attachments:** Reports can include photographs to help identify belongings.
- **Claim Submission:** Users can submit claims for found items.
- **Administrative Management:** Administrators can review reports and manage item statuses.
## Requirements

- Node.js 20.19+
- MongoDB (local, Docker, or a hosted MongoDB service)

The only application dependency is the official MongoDB Node.js driver.

## Run locally

1. Copy `.env.example` to `.env` and set `MONGODB_URI`, `MONGODB_DATABASE`, and a long random `ADMIN_TOKEN`.
2. Start MongoDB locally.
3. Install and start the app:

   ```sh
   npm install
   npm start
   ```

4. Open `http://localhost:3000`. The admin interface is at `http://localhost:3000/admin`.

The admin token is sent to the server as a bearer token. Do not expose it in public client code or commit it to source control.

## Run with Docker (recommended for the demo)

Only Docker Desktop is needed: no Node.js or MongoDB install on the PC.

**New to Docker?** Read [DOCKER.md](DOCKER.md): a step-by-step guide to how the containers work, how to select each database, the demo steps and common viva questions.

**Database package:** [database/campusfind-database.zip](database/campusfind-database.zip) contains an export of the CampusFind database plus its scripts. See [DOCKER.md, section 8](DOCKER.md#8-the-database-package-zip).

### How it is organised

```
                 docker compose up --build
                            |
     +----------------------+----------------------+
     |                      |                      |
 [ app ]                [ mongo ]              [ seed ]
 lostfound-app          lostfound-mongo        lostfound-seed
 Node.js website        MongoDB 7 server       runs once, loads
 built from Dockerfile  official mongo image   campusfind/*.js
 port 3000  -------->   port 27017             into mongo, exits
                        (27018 on your PC)
                            |
                     volume: mongodb_data   (data is kept)
```

| File | What it does |
| --- | --- |
| `Dockerfile` | Recipe for the **app** image: Node.js + `server.js` + `public/`. No database inside. |
| `compose.yaml` | Starts the **app** and **MongoDB** as separate containers on one network, plus the one-time **seed**. |
| `campusfind/` | Eman's database scripts: `seed.js` (collections, validation, sample data), `add_data.js` (40 more items), `queries.js` (all project queries). |
| `.dockerignore` | Files that are never copied into the image (`node_modules`, `.env`, `.git`). |
| `database/` | The database package zip, `export-database.ps1` to rebuild it, and `RESTORE.txt` with restore steps. |
| `DOCKER.md` | Beginner guide to the Docker setup and the viva demo. |

There are two databases in the one MongoDB container:

- `campusfind`: Eman's database project (users, items, activity_log), loaded automatically.
- `lost_and_found`: used by the website; it starts empty and fills as reports are posted.

The MongoDB container runs as a one-member **replica set** (`rs0`), because MongoDB transactions (`report_lost`, `report_found` and `rollback_demo` in `queries.js`) only work on a replica set.

### Demo steps

```sh
# 1. Start everything (first time downloads images, takes a few minutes)
docker compose up --build -d

# 2. Show the running containers
docker compose ps

# 3. Show that the seed container loaded the CampusFind data
docker compose logs seed

# 4. Open the website
#    http://localhost:3000         (public board)
#    http://localhost:3000/admin   (admin token: admin123)

# 5. Open the MongoDB shell inside the database container
docker compose exec mongo mongosh campusfind
```

Inside that mongosh shell:

```js
load("/campusfind/queries.js")
menu()              // lists all commands
counts()
top_category()
recovery_rate()
index_proof()
rollback_demo()     // transaction that fails and rolls back
show dbs            // shows both campusfind and lost_and_found
```

To connect MongoDB Compass from your PC, use `mongodb://localhost:27018/?directConnection=true`.

### Useful commands

| Command | Effect |
| --- | --- |
| `docker compose logs -f app` | Watch the website's log |
| `docker compose down` | Stop and remove the containers; the data stays in the volume |
| `docker compose down -v` | Also delete the data; the next `up` loads fresh CampusFind data |
| `docker compose up --build -d` | Rebuild after changing `server.js` or `public/` |

The demo admin token is `admin123`. To change it, create a `.env` file containing `ADMIN_TOKEN=your-secret` before running `docker compose up`.

The seed only runs when the `campusfind` database is empty, so restarting does not erase data added during the demo.

### App only, with an external MongoDB

To run only the application container and connect to an existing MongoDB instance, set `MONGODB_URI`, `MONGODB_DATABASE`, and `ADMIN_TOKEN` in `.env`, then run:

```sh
docker compose -f compose.external-db.yaml up --build
```

This is useful for a hosted MongoDB cluster or a MongoDB server on another machine. The standard `compose.yaml` always starts its own MongoDB container.

## Tests

Unit tests use Node's built-in test runner (no extra packages) and a fake database, so they run anywhere:

```sh
npm test
```

They check input validation, photo checks, that reporter emails stay private, the HTTP API (201/400/401/404 cases), `/healthz` and `/metrics`. A failing test stops both pipelines before any image is built.

## CI/CD

**Jenkins** ([Jenkinsfile](Jenkinsfile), declarative pipeline) runs on the Azure VM and is triggered by a GitHub webhook (with Poll SCM every 5 minutes as a fallback):

| Stage | What it does |
| --- | --- |
| Checkout | gets the commit and its short id |
| Unit tests | `npm ci`, syntax check and `npm test` inside a `node:22-alpine` container |
| Build image | `docker build` tagged with the commit id and `latest` |
| Integration test | starts app + MongoDB + seed with Docker Compose and runs [scripts/smoke-test.sh](scripts/smoke-test.sh) |
| Push image | pushes to `ghcr.io/hira493/lost-and-found` (main branch only) |
| Deploy to Kubernetes | [scripts/k8s-deploy.sh](scripts/k8s-deploy.sh): rolling update to the new image, waits for the pods; rolls back if they never become ready |
| Verify deployment | calls `/healthz` on the public service |

The registry token is stored as the Jenkins credential `ghcr-credentials`, never in the repository.

**GitHub Actions** ([.github/workflows/ci.yml](.github/workflows/ci.yml)) runs the same checks on every push and pull request, so a pull request shows a green or red check before it is merged, and publishes the image to GHCR after a merge to `main`.

Run the smoke test locally while the containers are running (`SKIP_WRITE=1` skips the test that posts a report):

```sh
SKIP_WRITE=1 bash scripts/smoke-test.sh
```

## Cloud deployment (Azure + Kubernetes)

| Folder / file | Purpose |
| --- | --- |
| [infra/azure-create-vm.sh](infra/azure-create-vm.sh) | Infrastructure as Code: resource group, Ubuntu VM with public IP, SSH-key login, firewall rules (Azure CLI) |
| [infra/vm-setup.sh](infra/vm-setup.sh) | runs on the VM: Docker, k3s (Kubernetes), Helm, Jenkins, least-privilege users, SSH hardening |
| [k8s/](k8s/) | Kubernetes YAML: namespace, MongoDB StatefulSet with a persistent volume, seed Job, app Deployment (2 replicas, probes, rolling update), LoadBalancer Service, HorizontalPodAutoscaler |
| [monitoring/](monitoring/) | Helm values for Prometheus + Grafana and the CampusFind dashboard |

```sh
# on your PC, once
az login
bash infra/azure-create-vm.sh                    # prints the public IP

# on the VM (ssh azureuser@<ip>)
git clone https://github.com/hira493/lost-and-found.git && cd lost-and-found
kubectl create namespace campusfind
kubectl -n campusfind create secret generic campusfind-secrets --from-literal=ADMIN_TOKEN="$(openssl rand -hex 24)"
bash scripts/k8s-deploy.sh                       # app at http://<ip>
bash monitoring/install-monitoring.sh            # Grafana at http://<ip>:30300
```

### Demo commands

```sh
kubectl -n campusfind get pods,svc,hpa,pvc
# self-healing: delete a pod and watch Kubernetes replace it
kubectl -n campusfind delete pod -l app=campusfind-app --wait=false; kubectl -n campusfind get pods -w
# rolling update and rollback
kubectl -n campusfind rollout history deployment/campusfind-app
kubectl -n campusfind rollout undo deployment/campusfind-app
# persistent storage: the database keeps its data after its pod is deleted
kubectl -n campusfind delete pod mongo-0
```

## Security

- No passwords or tokens in Git: the admin token, Grafana password and registry token live in Kubernetes Secrets or Jenkins credentials. `.gitignore` blocks `.env`, kubeconfig files and keys.
- The app container runs as the unprivileged `node` user, with a read-only file system and no Linux capabilities in Kubernetes.
- The VM accepts SSH keys only (no passwords, no root login), and SSH and Grafana are open only to the admin's IP.

## Data and limits

- Reports and claim requests are stored in the MongoDB `items` collection.
- Photos are stored as data URLs in MongoDB documents, limited to 5 MB each, and served separately so report listings stay small.
- The public API returns at most 100 reports and does not expose reporter email addresses.
- The admin API returns at most 200 reports and requires `ADMIN_TOKEN`.
- Report statuses: `open`, `matched`, `returned`, and `closed`.
