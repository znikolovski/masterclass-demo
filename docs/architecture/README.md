# WKND architecture diagrams

Standalone, self-contained Archify diagrams for the WKND cross-channel solution. Open any HTML file directly in a browser; no server or network access is required. Each file supports light/dark themes and interactive node details.

| Diagram | Audience | What it shows |
|---------|----------|---------------|
| [Executive solution map](./01-executive-solution-map.html) | Executives, stakeholders | Customer channels (web, iOS, Meta Muse, ChatGPT, Claude), WKND experience services, Adobe Experience Cloud, and the authorized transaction/activation layer |
| [Runtime topology](./02-runtime-topology.html) | Architects, engineers | Runtime systems and integrations: EDS + OF1 (including EDS-served LLM widgets), LLM Apps MCP, account/alias services, Edge/AAM/Analytics, API Mesh, Commerce, AAM intake, and Aero |
| [Customer journey](./03-customer-journey.html) | Product, marketing | The connected journey from discovery and planning through opt-in, segment qualification, OF1 complete kits, Commerce offers, and Aero booking |
| [Identity and audience data flow](./04-identity-audience.html) | Martech, privacy, data | Consent, server aliasing, Edge/AAM qualification, shared segments, signed intake, and consumers in Analytics, Target, and Commerce |
| [Climbing demo sequence](./05-climbing-demo.html) | Demo presenters | End-to-end rock-climbing scenario across Muse, WKND Account, Edge, AAM, OF1, API Mesh, Commerce, and Aero |

## Source specs

The Archify input specs live in [`source/`](./source/). To update a diagram, edit its spec and regenerate the matching HTML with Archify, then replace the file here.

The `docs/architecture/` folder is listed in `.hlxignore`, so these diagrams are kept in the repository but are not served by Edge Delivery Services.
