import { NextResponse } from 'next/server';
import { getMaintenanceStatus } from '@/lib/maintenance';
import { checkDBHealth } from '@/lib/db';

export async function GET() {
  try {
    const dbHealthy = await checkDBHealth();
    if (!dbHealthy) {
      return NextResponse.json(
        {
          success: false,
          status: 'degraded',
          database: 'disconnected',
          active: false,
          message: 'Database connectivity check failed',
          timestamp: new Date().toISOString(),
        },
        { status: 503 }
      );
    }

    const status = await getMaintenanceStatus();
    return NextResponse.json({
      success: true,
      status: 'healthy',
      database: 'connected',
      timestamp: new Date().toISOString(),
      ...status,
    }, { status: 200 });
  } catch (error) {
    console.error('Maintenance & health status error:', error.message);
    return NextResponse.json(
      {
        success: false,
        status: 'unhealthy',
        active: false,
        message: 'Unable to verify system health or load maintenance status',
      },
      { status: 503 }
    );
  }
}
