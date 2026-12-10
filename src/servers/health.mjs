#!/usr/bin/env node
import { serve } from './factory.mjs';
await serve('health', { caller: process.env.SANGATI_CALLER || 'mcp-client' });
