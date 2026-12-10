{
  description = "Storybook Canvas — device review Host, feedback service, and CLI for published Storybooks";

  # Match the NixOS release used by Hawk.
  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-26.05";

  # Vasco SDD CLI, pinned to the same API v3 revision as Matrix.
  inputs.vasco = {
    url = "github:dravengarden/vasco/134d21fb6309e546d8526443d593bba9376ed2ee";
    inputs.nixpkgs.follows = "nixpkgs";
  };

  outputs =
    { self, nixpkgs, vasco }:
    let
      system = "x86_64-linux";
      pkgs = import nixpkgs { inherit system; };
      storybook-canvas = pkgs.callPackage ./nix/package.nix { src = self; };
    in
    {
      packages.${system} = {
        inherit storybook-canvas;
        default = storybook-canvas;
      };

      nixosModules.default = import ./nix/module.nix { inherit self; };

      devShells.${system}.default = pkgs.mkShell {
        packages = [
          pkgs.bun
          pkgs.nodejs_24
          pkgs.just
          pkgs.sqlite
          vasco.packages.${system}.default
        ];
      };

      checks.${system} = {
        package = storybook-canvas;
        module-eval =
          (nixpkgs.lib.nixosSystem {
            inherit system;
            modules = [
              self.nixosModules.default
              {
                boot.isContainer = true;
                system.stateVersion = "26.05";
                users.users.draven = {
                  isNormalUser = true;
                  uid = 1000;
                };
                services.storybook-canvas = {
                  enable = true;
                  user = "draven";
                  agentUids = [ 1000 ];
                };
              }
            ];
          }).config.system.build.toplevel;
      };
    };
}
