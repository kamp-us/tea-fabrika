// The platform's module `cloudflare:workers`, typed by the platform's own package. workerd gives the module at run time; this tells the compiler what it
// holds, here and in every app that compiles this package's source, with none of the platform's globals.
declare module "cloudflare:workers" {
  import { CloudflareWorkersModule } from "@cloudflare/workers-types";

  export = CloudflareWorkersModule;
}
