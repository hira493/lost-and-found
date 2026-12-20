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
MY_IP="${MY_IP:-$(curl -s https://api.ipify.org)}"   # SSH and Grafana are opened only to this IP

# Your own public key in SSH_PUBKEY, or a key pair is created in ~/.ssh of this machine.
if [ -n "${SSH_PUBKEY:-}" ]; then KEY_ARGS=(--ssh-key-values "$SSH_PUBKEY"); else KEY_ARGS=(--generate-ssh-keys); fi

# --- Find a region + VM size this subscription can really use, then create the VM ---
# Student subscriptions allow only some regions (Azure Policy), have a core quota per
# VM family, and a size can be sold out in a region. So we list every size that has
# 2 vCPUs, no restriction and free quota, and try them in order until one works.
PREFERRED_LOCATIONS="centralindia uaenorth indiasouthcentral southindia malaysiawest koreacentral southeastasia eastasia westeurope eastus"
PREFERRED_SIZES="Standard_B2ms Standard_B2as_v2 Standard_D2as_v5 Standard_D2s_v5 Standard_D2as_v6 Standard_D2s_v6 Standard_D2s_v3 Standard_B2s Standard_B2als_v2 Standard_B2ls_v2"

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

# Prints "size" lines for one region, best first: 8 GB before 4 GB, preferred sizes first.
usable_sizes() {
  local loc=$1
  # VM families with at least 2 free cores, plus the total regional core quota
  local quota
  quota=$(az vm list-usage --location "$loc" --query "[].[name.value, limit, currentValue]" -o tsv 2>/dev/null) || return 0
  local regional_free
  regional_free=$(echo "$quota" | awk '$1=="cores"{print $2-$3}')
  [ "${regional_free:-0}" -ge 2 ] || return 0
  local families
  families=$(echo "$quota" | awk '$2-$3>=2{print $1}')
  # unrestricted sizes with 2 vCPUs: name family memoryGB
  az vm list-skus --location "$loc" --resource-type virtualMachines \
    --query "[?length(restrictions)==\`0\` && capabilities[?name=='vCPUs' && value=='2']].[name, family, capabilities[?name=='MemoryGB'].value | [0]]" \
    -o tsv 2>/dev/null |
  awk -v fams="$families" -v pref="$PREFERRED_SIZES" '
    BEGIN { n=split(fams, f, "\n"); for (i=1;i<=n;i++) ok[f[i]]=1
            m=split(pref, p, " "); for (i=1;i<=m;i++) rank[p[i]]=i }
    ok[$2] && ($3=="8" || $3=="4") && $1 !~ /Promo/ && $1 !~ /^Standard_[A-Za-z]+[0-9]+[a-z]*p/ && $1 !~ /^Standard_DC|^Standard_EC/ {
      r = ($1 in rank) ? rank[$1] : 50
      print ($3=="8" ? 0 : 100) + r, $1 }' |
  sort -n | awk '{print $2}' | head -4
}

az group create --name "$RG" --location "$(echo $CANDIDATES | awk '{print $1}')" --output none

CREATED=""
for loc in $CANDIDATES; do
  echo "Checking quota and VM sizes in $loc ..."
  SIZES=$(usable_sizes "$loc")
  if [ -z "$SIZES" ]; then echo "  no usable 2 vCPU size in $loc"; continue; fi
  for size in $SIZES; do
    echo "  trying $size in $loc ..."
    # Password login is disabled: only the SSH key can log in.
    if az vm create \
        --resource-group "$RG" --name "$VM" --location "$loc" \
        --image Ubuntu2204 --size "$size" \
        --admin-username "$ADMIN_USER" \
        --authentication-type ssh "${KEY_ARGS[@]}" \
        --vnet-name "$VM-vnet-$loc" --subnet default \
        --nsg "$VM-nsg-$loc" --nsg-rule NONE \
        --public-ip-address "$VM-ip-$loc" --public-ip-sku Standard \
        --custom-data infra/vm-setup.sh \
        --output table 2> /tmp/vm-create.err; then
      CREATED=yes; LOCATION=$loc; SIZE=$size; break 2
    fi
    echo "  failed: $(grep -o -E '(SkuNotAvailable|QuotaExceeded|RequestDisallowedByPolicy|[A-Za-z]+Error)[^.]*' /tmp/vm-create.err | head -1)"
  done
done
if [ -z "$CREATED" ]; then
  echo "Could not create a VM in any allowed region. See /tmp/vm-create.err" >&2
  exit 1
fi
echo "Created $VM ($SIZE) in $LOCATION"

NSG="$VM-nsg-$LOCATION"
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
