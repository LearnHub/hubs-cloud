// AVN: installs cert-manager on the current cluster and hands it the four
// HCCE certificates (root, assets-, stream-, cors-) so they renew automatically.
// Safe to re-run: every step is a kubectl apply.
const execSync = require('child_process').execSync;
const utils = require("../utils");

const CERT_MANAGER_VERSION = "v1.21.3";
const CERT_MANAGER_MANIFEST = `https://github.com/cert-manager/cert-manager/releases/download/${CERT_MANAGER_VERSION}/cert-manager.yaml`;

function run(command, options) {
  console.log(`> ${command}`);
  return execSync(command, { stdio: "inherit", ...options });
}

function applyTemplate(config, templateFile, outputFile) {
  const template = utils.readTemplate("cert_manager", templateFile);
  utils.writeOutputFile(utils.replacePlaceholders(template, config), "cert_manager", outputFile);
  // The cert-manager webhook can take a few seconds to accept requests after rollout
  for (let attempt = 1; ; attempt++) {
    try {
      run(`kubectl apply -f ${outputFile}`, { cwd: "cert_manager" });
      return;
    } catch (error) {
      if (attempt >= 6) {
        throw error;
      }
      console.log("apply failed, retrying in 10 seconds");
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10000);
    }
  }
}

function hasCoturn(config) {
  try {
    execSync(`kubectl get deployment coturn -n ${config.Namespace}`, { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

function main() {
  const config = utils.readConfig();
  console.log(`Setting up cert-manager ${CERT_MANAGER_VERSION} for: ${config.HUB_DOMAIN}`);

  run(`kubectl apply -f ${CERT_MANAGER_MANIFEST}`);
  for (const deployment of ["cert-manager", "cert-manager-cainjector", "cert-manager-webhook"]) {
    run(`kubectl rollout status deployment/${deployment} -n cert-manager --timeout=180s`);
  }

  applyTemplate(config, "certificates.yam", "certificates.yaml");

  if (hasCoturn(config)) {
    applyTemplate(config, "coturn-restart.yam", "coturn-restart.yaml");
  } else {
    console.log("No coturn deployment on this cluster: weekly coturn restart not needed");
  }

  run(`kubectl wait certificate --all -n ${config.Namespace} --for=condition=Ready --timeout=600s`);
  run(`kubectl get certificate -n ${config.Namespace}`);
}

try {
  main();
} catch (error) {
  console.error("cert-manager setup failed:", error.message);
  process.exit(1);
}
