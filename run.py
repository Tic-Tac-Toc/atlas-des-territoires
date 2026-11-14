#!/usr/bin/env python
"""Lance l'Atlas des territoires sur http://localhost:8765"""
import os
import socket

# Le serveur HTTP de Python fait une résolution DNS inverse au démarrage (getfqdn), qui peut
# bloquer longtemps selon le réseau : on la court-circuite, l'outil ne sert qu'en local.
socket.getfqdn = lambda name="": name or "localhost"

from app.server import app  # noqa: E402

if __name__ == "__main__":
    port = int(os.environ.get("PORT", 8765))
    print(f"Atlas des territoires : http://localhost:{port}", flush=True)
    app.run(host="127.0.0.1", port=port, debug=False, threaded=True)
