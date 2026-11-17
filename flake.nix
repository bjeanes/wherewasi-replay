{
  description = "Where Was I: re-living our 2010 Eurotrip";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixpkgs-unstable";
    flake-utils.url = "github:numtide/flake-utils";
  };

  outputs = { self, nixpkgs, flake-utils }:
    flake-utils.lib.eachDefaultSystem (system:
      let
        pkgs = nixpkgs.legacyPackages.${system};
        inherit (pkgs) lib;
        nodejs = pkgs.nodejs_26;

        wherewasi = pkgs.buildNpmPackage {
          pname = "wherewasi";
          version = "0.0.1";
          inherit nodejs;

          src = lib.fileset.toSource {
            root = ./.;
            fileset = lib.fileset.unions [
              ./package.json
              ./package-lock.json
              ./.npmrc
              ./vite.config.ts
              ./tsconfig.json
              ./src
              ./static
              ./scripts
            ];
          };

          # Fetches each package by the hash in the lockfile, so there isn't a
          # separate hash of all the dependencies to keep up to date.
          npmDeps = pkgs.importNpmLock { npmRoot = ./.; };
          npmConfigHook = pkgs.importNpmLock.npmConfigHook;

          nativeBuildInputs = [ pkgs.makeWrapper ];

          # The build bundles the dev dependencies. The scripts run from source
          # and only need the rest.
          installPhase = ''
            runHook preInstall
            npm prune --omit=dev --no-save
            mkdir -p $out/lib/wherewasi $out/bin
            cp -r build node_modules package.json scripts src $out/lib/wherewasi/
            makeWrapper ${lib.getExe nodejs} $out/bin/wherewasi \
              --add-flags $out/lib/wherewasi/build/index.js
            makeWrapper ${lib.getExe nodejs} $out/bin/wherewasi-sync \
              --add-flags $out/lib/wherewasi/scripts/sync-photos.ts
            runHook postInstall
          '';

          meta.mainProgram = "wherewasi";
        };
      in
      {
        packages = {
          default = wherewasi;
        } // lib.optionalAttrs pkgs.stdenv.hostPlatform.isLinux {
          # The server listens on PORT (3000 by default). The database and the
          # media cache belong on volumes, with DATABASE_PATH, MEDIA_CACHE_DIR,
          # IMMICH_URL and IMMICH_API_KEY set in the environment, as absolute
          # paths where they are paths. With TRIP_CONFIG pointing at a mounted
          # trip file, the server syncs from Immich when it starts and hourly.
          # wherewasi-sync runs a sync by hand.
          image = pkgs.dockerTools.buildLayeredImage {
            name = "wherewasi";
            tag = "latest";
            # nixpkgs builds Node to use OpenSSL's certificate store, rather
            # than its own copy, so the image needs one.
            contents = [ wherewasi pkgs.cacert ];
            # SQLite needs somewhere to put temporary files.
            extraCommands = "mkdir -m 1777 tmp";
            config = {
              Cmd = [ "/bin/wherewasi" ];
              Env = [
                "NODE_ENV=production"
                # OpenSSL looks for ca-certificates.crt, which cacert doesn't have.
                "SSL_CERT_FILE=/etc/ssl/certs/ca-bundle.crt"
              ];
              ExposedPorts."3000/tcp" = { };
            };
          };
        };

        devShells.default = pkgs.mkShell {
          packages = [
            nodejs
            pkgs.sqlite
            pkgs.postgresql # pg_restore, for reading the Heroku dump
            pkgs.exiftool
            pkgs.immich-go
          ];
        };
      });
}
