package com.beavent.backend.tenancy.internal;

import com.beavent.backend.platform.PublicEndpoints;
import java.util.List;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

@Configuration(proxyBeanMethods = false)
@EnableConfigurationProperties(TenancyProperties.class)
class TenancyConfiguration implements WebMvcConfigurer {

    private final Memberships memberships;

    TenancyConfiguration(Memberships memberships) {
        this.memberships = memberships;
    }

    /** What an invitation link opens can be read before signing in (the link's token is the key); answering needs it. */
    @Bean
    PublicEndpoints invitationPublicEndpoints() {
        return () -> List.of("/v1/invitations/preview");
    }

    @Override
    public void addInterceptors(InterceptorRegistry registry) {
        registry.addInterceptor(new OrgContextInterceptor(memberships)).addPathPatterns("/v1/orgs/*/**");
    }
}
