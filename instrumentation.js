export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') {
    return;
  }

  // Emit startup configuration diagnostics (never crash boot if optional infra isn't set locally)
  const otelEndpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
  if (otelEndpoint) {
    console.info(
      JSON.stringify({
        level: 'info',
        event: 'instrumentation_initialized',
        service: process.env.OTEL_SERVICE_NAME || 'kart-web',
        otelEndpointConfigured: true,
        timestamp: new Date().toISOString(),
      })
    );
  }
}
