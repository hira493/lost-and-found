# Lost and Found

A small community lost-and-found board built with Node.js, MongoDB, and browser-native JavaScript. Users can post lost or found item reports, attach a photo, and submit a claim on an open found item. Administrators can review reports and claims and update item status.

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

## CI/CD

GitHub Actions runs [.github/workflows/ci.yml](.github/workflows/ci.yml) on every push and pull request to `main`:

1. **Build and test:** installs the dependencies, checks the JavaScript syntax, builds the Docker image, starts the full stack (app, MongoDB and seed) with Docker Compose, and runs [scripts/smoke-test.sh](scripts/smoke-test.sh). The smoke test checks the pages, the public and admin APIs, server-side validation, that a new report is saved and its email stays hidden, and that the CampusFind data was loaded.
2. **Publish Docker image:** after the tests pass on `main`, the app image is pushed to GitHub Container Registry as `ghcr.io/hira493/lost-and-found` (tags `latest` and the short commit id).

Run the same smoke test locally while the containers are running (`SKIP_WRITE=1` skips the test that posts a report):

```sh
SKIP_WRITE=1 bash scripts/smoke-test.sh
```

## Cloud deployment

Deploy the container from the included `Dockerfile` to a container platform. Configure `MONGODB_URI` with a private/secured MongoDB Atlas connection string (or other managed MongoDB URI), `MONGODB_DATABASE`, `PORT` as required by the platform, and a strong `ADMIN_TOKEN` using the platform's secret manager. Restrict database network access to the application, enable HTTPS at the platform ingress, and configure health monitoring against the app endpoint before making it public.

## Data and limits

- Reports and claim requests are stored in the MongoDB `items` collection.
- Photos are stored as data URLs in MongoDB documents, limited to 5 MB each, and served separately so report listings stay small.
- The public API returns at most 100 reports and does not expose reporter email addresses.
- The admin API returns at most 200 reports and requires `ADMIN_TOKEN`.
- Report statuses: `open`, `matched`, `returned`, and `closed`.
