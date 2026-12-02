package com.beavent.backend.identity.internal;

import com.beavent.backend.identity.PhoneProofs;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.ProblemCode;
import java.util.UUID;
import org.springframework.stereotype.Component;

@Component
class PhoneProofsService implements PhoneProofs {

    private final Otps otps;

    PhoneProofsService(Otps otps) {
        this.otps = otps;
    }

    @Override
    public String verify(UUID challengeId, String code, Purpose purpose, UUID userId) {
        Otps.Verified verified = otps.verify(challengeId, code, purpose.name());
        String phone = verified.phone();
        // The code is used up either way; a code asked for by someone else, or for no phone, proves nothing here.
        if (phone == null || !java.util.Objects.equals(userId, verified.userId())) {
            throw new ApiException(ProblemCode.UNAUTHENTICATED, Otps.FAILED);
        }
        return phone;
    }
}
