// CampusFind - Jenkins declarative pipeline
//
// Flow: GitHub push -> Checkout -> Unit tests -> Build image -> Integration test
//       -> Push image to the registry -> Deploy to Kubernetes (k3s on the Azure VM) -> Verify
//
// Jenkins runs on the Azure VM (set up by infra/vm-setup.sh and infra/jenkins/setup-jenkins.sh):
//   - Docker and kubectl are installed, and the "jenkins" user has its own kubeconfig
//   - Images go to the private registry on the VM (localhost:5000, reachable only from
//     the VM itself), which Kubernetes pulls from. No registry password is needed, so
//     no secret is stored in Jenkins or in this repository.

pipeline {
  agent any

  environment {
    IMAGE      = 'localhost:5000/campusfind'
    APP_URL    = 'http://localhost'          // k3s ServiceLB publishes the app on port 80
  }

  triggers {
    githubPush()                  // GitHub webhook -> http://<vm-ip>:8080/github-webhook/
    pollSCM('H/5 * * * *')        // fallback: check GitHub every 5 minutes
  }

  options {
    timestamps()
    timeout(time: 30, unit: 'MINUTES')
    disableConcurrentBuilds()
    buildDiscarder(logRotator(numToKeepStr: '20'))
  }

  stages {
    stage('Checkout') {
      steps {
        checkout scm
        script {
          env.TAG = sh(script: 'git rev-parse --short=7 HEAD', returnStdout: true).trim()
        }
        echo "Building commit ${env.TAG}"
      }
    }

    stage('Unit tests') {
      // Runs inside a throwaway Node.js container, so Jenkins does not need Node installed.
      // A failing test stops the pipeline here: no image is built or deployed.
      steps {
        sh '''
          docker run --rm -v "$WORKSPACE":/src -w /src node:22-alpine \
            sh -c "npm ci && node --check server.js && npm test"
        '''
      }
    }

    stage('Build image') {
      steps {
        sh 'docker build -t "$IMAGE:$TAG" -t "$IMAGE:latest" --label org.opencontainers.image.source=https://github.com/hira493/lost-and-found --label org.opencontainers.image.revision="$TAG" .'
      }
    }

    stage('Integration test') {
      // Starts app + MongoDB + seed with Docker Compose and runs the smoke test against it.
      steps {
        sh '''
          docker compose up --build -d
          bash scripts/smoke-test.sh
        '''
      }
      post {
        failure { sh 'docker compose logs --no-color || true' }
        always  { sh 'docker compose down -v || true' }
      }
    }

    stage('Push image') {
      when { expression { env.GIT_BRANCH in ['main', 'origin/main'] } }
      steps {
        sh 'docker push "$IMAGE:$TAG" && docker push "$IMAGE:latest"'
      }
    }

    stage('Deploy to Kubernetes') {
      when { expression { env.GIT_BRANCH in ['main', 'origin/main'] } }
      steps {
        // Rolling update to the image of this exact commit; waits until the new pods are ready.
        sh 'IMAGE_REPO="$IMAGE" IMAGE_TAG="$TAG" bash scripts/k8s-deploy.sh'
      }
      post {
        // If the new version never becomes ready, roll back to the last working one.
        failure { sh 'kubectl -n campusfind rollout undo deployment/campusfind-app || true' }
      }
    }

    stage('Verify deployment') {
      when { expression { env.GIT_BRANCH in ['main', 'origin/main'] } }
      steps {
        sh '''
          for i in $(seq 1 20); do
            curl -fsS "$APP_URL/healthz" && exit 0
            sleep 3
          done
          echo "App did not answer on $APP_URL" >&2
          exit 1
        '''
      }
    }
  }

  post {
    success { echo "CampusFind ${env.TAG} is built, tested and deployed." }
    failure { echo 'Pipeline failed - check the stage that is red above.' }
    always  { sh 'docker image prune -f || true' }
  }
}
