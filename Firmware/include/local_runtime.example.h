#pragma once

// Copy to ignored local_runtime.h for esp32dev_remote_control_local only.
// Use the local TLS server's LAN address and a certificate with a matching SAN.
#define LOCAL_BACKEND_URL "https://192.168.1.50:8444"

// Replace this placeholder with the issuing root CA's public PEM certificate.
// Never include a CA/server private key here. TLS verification stays enabled.
static const char LOCAL_ROOT_CA[] = "replace-with-your-local-root-CA-PEM";
