# Docker guide: how this project runs

This guide explains, in simple steps, how the project runs in Docker, why MongoDB has its own container, and how to demo it in the viva.

## 1. The big picture

The project has two parts:

1. **The website**: Node.js code in `server.js` and `public/`.
2. **The database**: MongoDB. It holds Eman's CampusFind database and the website's data.

Each part runs in its **own container**. A container is a small, isolated box that has everything one program needs to run.

```
                  docker compose up --build -d
                              |
      +-----------------------+-----------------------+
      |                       |                       |
  [ app ]                 [ mongo ]               [ seed ]
  our website             MongoDB 7 server        runs once
  built from Dockerfile   official image          loads campusfind/*.js
  port 3000  ---------->  port 27017              then stops
                          (27018 on your PC)
                              |
                       volume: mongodb_data
                       (the data is saved here)
```

**Why a separate container for MongoDB?**

- Each container does one job. The website can be rebuilt or restarted without touching the database.
- The database keeps its data in a **volume**, so it survives restarts and rebuilds.
- To use another database later (for example MongoDB Atlas), only the connection string changes. The website code stays the same.

## 2. The Docker files

| File | What it is |
| --- | --- |
| [`Dockerfile`](Dockerfile) | Recipe for the **app image**: Node.js + our code. MongoDB is not inside it. |
| [`compose.yaml`](compose.yaml) | Starts all 3 containers together and connects them. |
| [`compose.external-db.yaml`](compose.external-db.yaml) | Runs only the app, connected to a MongoDB somewhere else (for example Atlas). |
| [`.dockerignore`](.dockerignore) | Files never copied into the image: `node_modules`, `.env`, `.git`. |
| [`campusfind/`](campusfind/) | Eman's database scripts: `seed.js`, `add_data.js`, `queries.js`. |
| [`database/`](database/) | The database package (zip) and the script that creates it. |

### Dockerfile, line by line

```dockerfile
FROM node:22-alpine          # start from a small official Node.js image
WORKDIR /app                 # work inside the /app folder in the container
COPY package*.json ./        # copy the package list first
RUN npm ci --omit=dev        # install the MongoDB driver
COPY server.js ./            # copy our server
COPY public ./public         # copy the web pages
ENV NODE_ENV=production
EXPOSE 3000                  # the app listens on port 3000
CMD ["npm", "start"]         # command that runs when the container starts
```

Package files are copied before the code on purpose. Docker caches each step, so when only the code changes, `npm ci` is not run again and rebuilds are fast.

### compose.yaml: the 3 services

| Service | Image | What it does |
| --- | --- | --- |
| `mongo` | `mongo:7` (official) | The database server. Data is stored in the `mongodb_data` volume. It runs as a one-member **replica set** (`rs0`), because MongoDB transactions only work on a replica set. |
| `seed` | `mongo:7` | Runs once. If `campusfind` is empty, it loads `seed.js` and `add_data.js`, then stops. |
| `app` | built from our `Dockerfile` | The website on port 3000. It waits until `mongo` is healthy before starting. |

## 3. How the app finds the database

All containers in a compose file share one private network, and each one can reach the others **by service name**. That is why the app's connection string is:

```
mongodb://mongo:27017/?directConnection=true
            ^ the service name "mongo", not "localhost"
```

The app gets this from environment variables in `compose.yaml`:

```yaml
environment:
  MONGODB_URI: mongodb://mongo:27017/?directConnection=true
  MONGODB_DATABASE: lost_and_found
  ADMIN_TOKEN: ${ADMIN_TOKEN:-admin123}
```

`server.js` reads them with `process.env.MONGODB_URI` and `process.env.MONGODB_DATABASE`. Nothing is hard-coded, so the same image works with any MongoDB.

## 4. Two databases, one MongoDB server

| Database | Who uses it | Where its data comes from |
| --- | --- | --- |
| `campusfind` | Eman's database project | Loaded by the `seed` container from `campusfind/seed.js` and `add_data.js` |
| `lost_and_found` | The website | Saved by `server.js` when someone posts a report or a claim |

**Selecting a database:**

- **In mongosh:** `use campusfind` or `use lost_and_found`, or name it when you open the shell:
  ```sh
  docker compose exec mongo mongosh campusfind
  docker compose exec mongo mongosh lost_and_found
  ```
- **For the website:** change `MONGODB_DATABASE` in `compose.yaml`.
- **In Compass:** both databases appear in the left sidebar.

**Where a website report goes:**

```
Form in browser -> app.js -> POST /api/items -> server.js -> items.insertOne()
                                                       -> lost_and_found.items
```

## 5. Demo steps for the viva

Start **Docker Desktop** first and wait until it says "Engine running".

```sh
# 1. Build and start everything
docker compose up --build -d

# 2. Show the containers (mongo and app are "Up", mongo is "healthy")
docker compose ps

# 3. Show that the seed container loaded the CampusFind data
docker compose logs seed

# 4. Show the website
#    http://localhost:3000        public board
#    http://localhost:3000/admin  admin panel (token: admin123)

# 5. Open the MongoDB shell inside the database container
docker compose exec mongo mongosh campusfind
```

Inside mongosh:

```js
show dbs                     // campusfind and lost_and_found
show collections             // users, items, activity_log
db.users.countDocuments()    // 7
db.items.countDocuments()    // 52
load("/campusfind/queries.js")
menu()                       // lists all project queries
counts()
top_category()
recovery_rate()
index_proof()
rollback_demo()              // a transaction that fails and rolls back
exit
```

**Live demo of the website saving to MongoDB:**

1. Post a report on `http://localhost:3000`.
2. Show it in the database:
   ```sh
   docker compose exec mongo mongosh lost_and_found --eval "db.items.find()"
   ```

**MongoDB Compass:** connect with

```
mongodb://localhost:27018/?directConnection=true
```

## 6. Viva questions and answers

**What is the difference between an image and a container?**
An image is the recipe or template, like a class. A container is a running copy of it, like an object. Our `Dockerfile` makes the `lost-and-found-app` image, and `docker compose up` starts a container from it.

**Why is MongoDB not inside our Dockerfile?**
Each container should do one job. MongoDB uses its official image (`mongo:7`) in a separate container. This keeps our app image small, and the database can be updated or replaced on its own.

**How does the app connect to MongoDB?**
Through Docker's network, using the service name: `mongodb://mongo:27017`. Compose gives every service a hostname equal to its name.

**Where is the data stored? What happens if the container is deleted?**
In the named volume `mongodb_data`. `docker compose down` removes the containers but keeps the volume, so the data stays. Only `docker compose down -v` deletes it.

**Why port 27018 on the PC?**
`"27018:27017"` maps port 27017 inside the container to 27018 on the PC. It avoids a clash with any MongoDB already installed on the PC.

**Why a replica set for only one server?**
MongoDB transactions (`report_lost`, `report_found`, `rollback_demo`) only work on a replica set. A one-member replica set makes them work locally.

**Why `directConnection=true`?**
The replica set member is registered as `mongo:27017`. Only containers know that name. `directConnection=true` tells the client to talk to the server it was given, instead of looking up the member name.

**What does the seed container do, and why does it not erase data?**
It runs `seed.js` and `add_data.js` once, and only if `campusfind.users` is empty. If data already exists, it prints a message and stops.

**How does the app wait for the database?**
`depends_on` with `condition: service_healthy`. The `mongo` healthcheck only reports healthy when the database accepts writes.

**How would you deploy it?**
Build the same `Dockerfile` on a cloud container platform. Set `MONGODB_URI` to a managed MongoDB such as Atlas, and keep `ADMIN_TOKEN` in the platform's secret manager.

## 7. Useful commands

| Command | Effect |
| --- | --- |
| `docker compose up --build -d` | Build and start everything. Run again after changing `server.js` or `public/`. |
| `docker compose ps` | Show the containers |
| `docker compose logs -f app` | Watch the website's log |
| `docker compose logs seed` | See what the seed loaded |
| `docker compose exec mongo mongosh` | Open the MongoDB shell |
| `docker compose down` | Stop and remove the containers; the data stays |
| `docker compose down -v` | Also delete the data; the next `up` loads fresh CampusFind data |

## 8. The database package (zip)

[`database/campusfind-database.zip`](database/campusfind-database.zip) is the database in one file:

- `dump/`: an exact export (`mongodump`) of the `campusfind` database, with its validation rules and indexes
- `scripts/`: `seed.js`, `add_data.js` and `queries.js`
- `README.txt`: how to restore it

To make a fresh zip from the current data (project must be running):

```powershell
powershell -ExecutionPolicy Bypass -File database\export-database.ps1
```

Add `-IncludeWebsite` to also export the website's `lost_and_found` database. Keep that version out of GitHub, because it contains the emails people typed into the site.

To restore it into the project's container:

```sh
docker cp dump lostfound-mongo:/tmp/dump
docker exec lostfound-mongo mongorestore --drop /tmp/dump
```

## 9. Common problems

| Problem | Fix |
| --- | --- |
| `failed to connect to the docker API ... dockerDesktopLinuxEngine` | Docker Desktop is not running. Start it and wait for "Engine running". |
| Compass does not connect to `localhost:27017` | Use port **27018** and add `?directConnection=true`. |
| Website still shows the old design | Run `docker compose up --build -d`, then press **Ctrl+F5** in the browser. |
| Port 3000 or 27018 is already in use | Close the other program, or change the left number in `ports:` in `compose.yaml`. |
