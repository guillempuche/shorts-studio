{
  description = "shorts-studio development shell";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixpkgs-unstable";
    flake-utils.url = "github:numtide/flake-utils";
    # Spec-driven planning CLI, pinned so every shell gets the same version.
    openspec.url = "github:Fission-AI/OpenSpec/v2.3.0";
  };

  outputs = { self, nixpkgs, flake-utils, openspec }:
    flake-utils.lib.eachDefaultSystem (system:
      let
        pkgs = nixpkgs.legacyPackages.${system};
        # Nix's pnpm runs on a Node of its own, while the CLI runs on nodejs_26 and the build runs
        # no package scripts. So pnpm checks engines against nodejs_26, and package.json's
        # devEngines runtime check (meant for contributors' machines) is skipped.
        pnpmSettings = {
          pnpm_config_node_version = pkgs.nodejs_26.version;
          pnpm_config_runtime_on_fail = "ignore";
        };
      in
      {
        # `nix run github:guillempuche/shorts-studio -- doctor`, or `nix profile install`.
        # Node runs the TypeScript source directly, with ffmpeg-full (libass, for burned-in
        # captions) on its PATH. yt-dlp is left to the user: Instagram and TikTok break
        # old versions, and a pinned copy would age with the flake lock.
        packages.default = pkgs.stdenv.mkDerivation (finalAttrs: {
          pname = "shorts-studio";
          version = (builtins.fromJSON (builtins.readFile ./apps/cli/package.json)).version;

          # Only what the build reads, so docs and the vendored Effect source don't cause rebuilds.
          src = pkgs.lib.fileset.toSource {
            root = ./.;
            fileset = pkgs.lib.fileset.unions [
              ./package.json
              ./pnpm-lock.yaml
              ./pnpm-workspace.yaml
              ./apps
              ./packages
              ./NOTICE
            ];
          };

          nativeBuildInputs = [
            pkgs.nodejs_26
            pkgs.pnpm_12
            pkgs.pnpmConfigHook
            pkgs.makeWrapper
          ];

          pnpmDeps = pkgs.fetchPnpmDeps {
            inherit (finalAttrs) pname version src;
            inherit (pnpmSettings) pnpm_config_node_version pnpm_config_runtime_on_fail;
            pnpm = pkgs.pnpm_12;
            fetcherVersion = 5;
            hash = "sha256-b2r9gAjO2qXmPuU5pfZMQmsQ0jy9qEqwZkc/ExuvOT0=";
          };

          # The build sandbox has no network, and pnpm's supply-chain check (pnpm-workspace.yaml)
          # needs the registry. CI's `pnpm install --frozen-lockfile` already enforces that check
          # on every push, so this offline install trusts the lockfile it receives.
          env = pnpmSettings // {
            pnpm_config_trust_lockfile = "true";
          };

          # Only what the CLI needs at run time. Pruning afterwards instead would re-run pnpm's
          # supply-chain check, which needs the network the sandbox doesn't have.
          pnpmInstallFlags = [ "--prod" ];

          dontBuild = true;

          installPhase = ''
            runHook preInstall
            # Tests and their helpers (src/test/) never run here.
            find apps packages -name '*.test.ts' -delete
            find apps packages -type d -path '*/src/test' -prune -exec rm -r {} +
            mkdir -p $out/lib/shorts-studio
            cp -R package.json node_modules apps packages $out/lib/shorts-studio/
            # The shipped fonts' licences go with them (OFL-1.1).
            mkdir -p $out/share/doc/shorts-studio
            cp NOTICE packages/providers/fonts/OFL-*.txt $out/share/doc/shorts-studio/
            makeWrapper ${pkgs.nodejs_26}/bin/node $out/bin/shorts-studio \
              --add-flags "--disable-warning=ExperimentalWarning $out/lib/shorts-studio/apps/cli/src/main.ts" \
              --prefix PATH : ${pkgs.lib.makeBinPath [ pkgs.ffmpeg-full pkgs.aubio ]}
            runHook postInstall
          '';

          # Takumi's npm build has to load under Nix's own Node, with no /lib and no network:
          # `config show` with render.text takumi draws one picture with it. With ass, libass must
          # draw the shipped Inter from its folder, not a system font (there is none here). And the
          # review page's bundle, a generated module, must be served by the package as built.
          doInstallCheck = true;
          installCheckPhase = ''
            runHook preInstallCheck
            export HOME=$TMPDIR SHORTS_DATA_DIR=$TMPDIR/data SHORTS_POSTS_DIR=$TMPDIR/posts \
              SHORTS_CACHE_DIR=$TMPDIR/cache
            SHORTS_RENDER_TEXT=takumi $out/bin/shorts-studio config show --json > checks.json
            grep -q '"name":"takumi","status":"ok"' checks.json
            $out/bin/shorts-studio config show --json > ass.json
            grep -q '"name":"ass fonts","status":"ok"' ass.json
            $out/bin/shorts-studio font list --json | grep -q '"family":"Noto Color Emoji"'
            # The review page's bundle travels with apps/: review serve must serve it from here.
            $out/bin/shorts-studio review serve --day today --json > serve.json &
            serve=$!
            for _ in $(seq 1 150); do grep -q '"address"' serve.json && break; sleep 0.2; done
            address=$(sed -n 's/.*"address":"\([^"]*\)".*/\1/p' serve.json)
            served=0
            timeout 30 ${pkgs.nodejs_26}/bin/node -e \
              'fetch(process.argv[1] + "page.js").then(async (r) => process.exit(r.ok && (await r.text()).length > 100000 ? 0 : 1))' \
              "$address" || served=$?
            kill $serve 2>/dev/null || true
            [ "$served" -eq 0 ] || { echo "review serve didn't serve the review page's script"; exit 1; }
            runHook postInstallCheck
          '';
          # The check above listens on 127.0.0.1, which the macOS build sandbox allows only with this.
          __darwinAllowLocalNetworking = true;

          meta = {
            description = (builtins.fromJSON (builtins.readFile ./apps/cli/package.json)).description;
            homepage = "https://github.com/guillempuche/shorts-studio";
            license = pkgs.lib.licenses.asl20;
            mainProgram = "shorts-studio";
            platforms = pkgs.lib.platforms.unix;
          };
        });

        # Renders a draft with ass and takumi inside the build sandbox, which on Linux has no
        # network and nothing outside the package's closure (scripts/offline-render.sh).
        # macOS builds aren't sandboxed by default, so the check is Linux only.
        checks = pkgs.lib.optionalAttrs pkgs.stdenv.isLinux {
          offline-render = pkgs.runCommand "shorts-studio-offline-render"
            {
              nativeBuildInputs = [ pkgs.ffmpeg-full pkgs.strace pkgs.jq ];
              SHORTS_STUDIO = pkgs.lib.getExe self.packages.${system}.default;
            }
            ''
              sh ${./scripts/offline-render.sh}
              touch $out
            '';
        };

        devShells.default = pkgs.mkShell {
          buildInputs = [
            pkgs.nodejs_26
            # Switches itself to the exact version in package.json's `packageManager`.
            pkgs.pnpm_12
            # The full build: draft renders burn captions with the `subtitles` filter, which
            # needs libass and freetype. Common minimal builds (Homebrew's included) lack them.
            pkgs.ffmpeg-full
            # aubiotrack finds music's beat, so music posts are cut on it.
            pkgs.aubio
            openspec.packages.${system}.default
          ];
          # yt-dlp is deliberately absent: Instagram and TikTok break old versions often, so
          # install it yourself and keep it current (`pip install -U yt-dlp`).

          # Every `nix develop -c <command>` runs this first, so it does nothing slow for them. The
          # hooks are installed once (lefthook keeps them current itself), and the versions, which
          # start four programs, are only for a person who opens the shell.
          shellHook = ''
            [ -e "$(git rev-parse --git-path hooks/pre-push 2>/dev/null)" ] || pnpm exec lefthook install >/dev/null 2>&1 || true
            [ ! -t 1 ] || echo "shorts-studio: node $(node --version), pnpm $(pnpm --version 2>/dev/null || echo '?'), $(ffmpeg -version 2>/dev/null | head -1 | cut -d' ' -f1-3), openspec $(openspec --version 2>/dev/null)"
          '';
        };
      });
}
