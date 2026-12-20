#!/usr/bin/env bash
# Infrastructure as Code: creates the Azure resources for CampusFind with the Azure CLI.
# Run from your PC (or Azure Cloud Shell) after "az login":
#
#   bash infra/azure-create-vm.sh
#
# Creates: resource group, Ubuntu 22.04 VM with a public IP, SSH-key login only,
# and firewall (NSG) rules for SSH, the app, Jenkins and Grafana.
set -euo pipefail

RG="${RG:-campusfind-rg}"
VM="${VM:-campusfind-vm}"
ADMIN_USER="${ADMIN_USER:-azureuser}"
MY_IP="${MY_IP:-$(curl -s https://api.ipify.org)}"   # SSH and Jenkins are opened only to this IP

# --- Pick a region and VM size that this subscription can really use ---
# Student subscriptions allow only some regions (Azure Policy), and a size can be
# sold out in a region. We want 2 vCPUs and 8 GB RAM (4 GB at least) for
# k3s + Jenkins + monitoring.
PREFERRED_LOCATIONS="centralindia uaenorth indiasouthcentral southindia malaysiawest koreacentral southeastasia eastasia westeurope eastus"
PREFERRED_SIZES="Standard_B2ms Standard_B2as_v2 Standard_D2as_v5 Standard_D2s_v5 Standard_D2as_v6 Standard_D2s_v6 Standard_D2ads_v6 Standard_D2s_v3"

ALLOWED=$(az policy assignment list --query "[].parameters.listOfAllowedLocations.value[]" -o tsv 2>/dev/null | tr '[:upper:]' '[:lower:]' | sort -u || true)
if [ -n "${LOCATION:-}" ]; then
  CANDIDATES="$LOCATION"
elif [ -n "$ALLOWED" ]; then
  echo "Regions allowed by the subscription policy: $(echo $ALLOWED)"
  CANDIDATES=""
  for loc in $PREFERRED_LOCATIONS; do echo "$ALLOWED" | grep -qx "$loc" && CANDIDATES="$CANDIDATES $loc"; done
  for loc in $ALLOWED; do case " $CANDIDATES " in *" $loc "*) ;; *) CANDIDATES="$CANDIDATES $loc" ;; esac; done
else
  CANDIDATES="$PREFERRED_LOCATIONS"
fi

# sizes with 2 vCPUs and the given RAM that have no restriction for this subscription
sizes_with() {  # location memoryGB
  az vm list-skus --location "$1" --resource-type virtualMachines \
    --query "[?length(restrictions)==\`0\` && capabilities[?name=='vCPUs' && value=='2'] && capabilities[?name=='MemoryGB' && value=='$2']].name" \
    -o tsv 2>/dev/null || true
}

LOCATION_FOUND=""; SIZE_FOUND=""
for loc in $CANDIDATES; do
  echo "Checking VM sizes in $loc ..."
  for mem in 8 4; do
    AVAILABLE=$(sizes_with "$loc" "$mem")
    [ -z "$AVAILABLE" ] && continue
    for size in ${SIZE:-$PREFERRED_SIZES}; do
      if echo "$AVAILABLE" | grep -qx "$size"; then LOCATION_FOUND=$loc; SIZE_FOUND=$size; break 3; fi
    done
    if [ -z "${SIZE:-}" ]; then   # none of the preferred ones: take any 2 vCPU size with this RAM
      LOCATION_FOUND=$loc; SIZE_FOUND=$(echo "$AVAILABLE" | grep -v -E 'Promo|^Standard_[A-Za-z]+[0-9]+[a-z]*p' | head -1)
      [ -n "$SIZE_FOUND" ] && break 2
    fi
  done
  echo "  nothing suitable in $loc"
done
if [ -z "$SIZE_FOUND" ]; then
  echo "No suitable VM size found. Try: LOCATION=<region> SIZE=<size> bash infra/azure-create-vm.sh" >&2
  exit 1
fi
LOCATION=$LOCATION_FOUND; SIZE=$SIZE_FOUND
echo "Using region $LOCATION and size $SIZE"

az group create --name "$RG" --location "$LOCATION" --output table

# Password login is disabled. Give your own public key in SSH_PUBKEY, or a key pair
# is created in ~/.ssh of the machine running this script.
if [ -n "${SSH_PUBKEY:-}" ]; then KEY_ARGS=(--ssh-key-values "$SSH_PUBKEY"); else KEY_ARGS=(--generate-ssh-keys); fi

az vm create \
  --resource-group "$RG" --name "$VM" \
  --image Ubuntu2204 --size "$SIZE" \
  --admin-username "$ADMIN_USER" \
  --authentication-type ssh "${KEY_ARGS[@]}" \
  --public-ip-sku Standard \
  --nsg-rule NONE \
  --custom-data infra/vm-setup.sh \
  --output table

NSG="${VM}NSG"
rule() {  # name priority port source
  az network nsg rule create --resource-group "$RG" --nsg-name "$NSG" \
    --name "$1" --priority "$2" --destination-port-ranges "$3" \
    --source-address-prefixes "$4" --protocol Tcp --access Allow --output none
}
rule allow-ssh     1000 22    "$MY_IP"     # SSH only from your own IP
rule allow-http    1010 80    '*'          # CampusFind website (public)
rule allow-jenkins 1020 8080  '*'          # Jenkins (GitHub webhook must reach it)
rule allow-grafana 1030 30300 "$MY_IP"     # Grafana dashboard only from your own IP

IP=$(az vm show -d -g "$RG" -n "$VM" --query publicIps -o tsv)
echo
echo "VM ready. Public IP: $IP"
echo "  SSH:      ssh $ADMIN_USER@$IP"
echo "  Website:  http://$IP            (after the first deploy)"
echo "  Jenkins:  http://$IP:8080"
echo "  Grafana:  http://$IP:30300      (after monitoring/install-monitoring.sh)"
echo "The VM installs k3s, Docker, Jenkins and Helm by itself (infra/vm-setup.sh); give it ~5 minutes."
echo "To delete everything later:  az group delete --name $RG --yes"
