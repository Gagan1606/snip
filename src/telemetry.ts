import "dotenv/config";
import { NodeSDK } from "@opentelemetry/sdk-node";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";

const endpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
let sdk: NodeSDK | undefined;

export async function startTelemetry(): Promise<void> {
  if (!endpoint) return;
  const headers = Object.fromEntries(
    (process.env.OTEL_EXPORTER_OTLP_HEADERS ?? "")
      .split(",")
      .filter(Boolean)
      .map((pair) => {
        const separator = pair.indexOf("=");
        return [
          pair.slice(0, separator).trim(),
          pair.slice(separator + 1).trim(),
        ];
      })
      .filter(([name, value]) => name && value),
  );
  sdk = new NodeSDK({
    traceExporter: new OTLPTraceExporter({
      url: `${endpoint.replace(/\/$/, "")}/v1/traces`,
      headers,
    }),
  });
  await sdk.start();
}

export async function stopTelemetry(): Promise<void> {
  if (sdk) await sdk.shutdown();
}
