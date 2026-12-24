package com.beavent.backend.platform.web;

import com.beavent.backend.platform.Limits;
import com.beavent.backend.platform.Timings;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Configuration;

/** Binds the tunable rate limits and booking times (docs/ops/configuration.md). */
@Configuration(proxyBeanMethods = false)
@EnableConfigurationProperties({Limits.class, Timings.class})
class LimitsConfiguration {}
