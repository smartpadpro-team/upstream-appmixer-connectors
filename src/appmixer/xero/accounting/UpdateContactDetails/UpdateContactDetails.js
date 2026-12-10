'use strict';

const XeroClient = require('../../XeroClient');
const { inPorts } = require('./component.json');

const detailFields = Object.keys(inPorts[0].schema.properties)
    .filter(key => !['tenantId', 'ContactID', 'Addresses', 'Phones', 'PaymentTerms'].includes(key));

function isFilled(value) {
    return value != null && (typeof value !== 'string' || value.trim() !== '');
}

function typedUpdates(input, typeField, context) {
    const items = Array.isArray(input) ? input : input?.AND || [];
    const updates = new Map();
    for (const item of items) {
        const { [typeField]: type, ...details } = item || {};
        const fields = Object.fromEntries(Object.entries(details).filter(([, value]) => isFilled(value)));
        if (!Object.keys(fields).length) {
            continue;
        }
        if (!isFilled(type)) {
            throw new context.CancelError(`${typeField} is required when updating its details.`);
        }
        updates.set(type, { ...updates.get(type), [typeField]: type, ...fields });
    }
    return updates;
}

function mergeByType(current = [], updates, typeField) {
    const entries = new Map(current.map(item => [item[typeField], item]));
    for (const [type, update] of updates) {
        entries.set(type, { ...entries.get(type), ...update });
    }
    return [...entries.values()];
}

function paymentTermsUpdates(input, context) {
    if (!isFilled(input)) {
        return {};
    }
    try {
        const terms = typeof input === 'string' ? JSON.parse(input) : input;
        if (!terms || typeof terms !== 'object' || Array.isArray(terms)) {
            throw new Error('Expected a payment terms object.');
        }
        const updates = {};
        for (const key of ['Bills', 'Sales']) {
            const fields = Object.fromEntries(['Day', 'Type']
                .filter(field => isFilled(terms[key]?.[field]))
                .map(field => [field, terms[key][field]]));
            if (Object.keys(fields).length) {
                updates[key] = fields;
            }
        }
        return updates;
    } catch (error) {
        throw new context.CancelError('Payment Terms must be a JSON object with Bills or Sales terms.');
    }
}

module.exports = {

    async receive(context) {

        const input = context.messages.in.content;
        const { tenantId, ContactID, Addresses, Phones, PaymentTerms } = input;
        if (!isFilled(tenantId)) {
            throw new context.CancelError('Tenant ID is required!');
        }
        if (!isFilled(ContactID)) {
            throw new context.CancelError('Contact ID is required!');
        }

        const details = Object.fromEntries(detailFields
            .filter(key => isFilled(input[key]))
            .map(key => [key, input[key]]));
        const addresses = typedUpdates(Addresses, 'AddressType', context);
        const phones = typedUpdates(Phones, 'PhoneType', context);
        const terms = paymentTermsUpdates(PaymentTerms, context);
        const termTypes = Object.keys(terms);

        const url = `/api.xro/2.0/Contacts/${encodeURIComponent(ContactID.trim())}`;
        let contact;
        try {
            const xc = new XeroClient(context, tenantId);
            // Merge nested details against the current contact to preserve blank fields and other types.
            if (addresses.size || phones.size || termTypes.length || !Object.keys(details).length) {
                const { Contacts } = await xc.request('GET', url);
                contact = Contacts[0];
                if (!contact) {
                    throw new Error('Contact not found in Xero.');
                }
                if (addresses.size) {
                    details.Addresses = mergeByType(contact.Addresses, addresses, 'AddressType');
                }
                if (phones.size) {
                    details.Phones = mergeByType(contact.Phones, phones, 'PhoneType');
                }
                if (termTypes.length) {
                    details.PaymentTerms = { ...contact.PaymentTerms };
                    for (const key of termTypes) {
                        details.PaymentTerms[key] = { ...details.PaymentTerms[key], ...terms[key] };
                    }
                }
            }
            if (Object.keys(details).length) {
                const { Contacts } = await xc.request('POST', url, { data: { ContactID: ContactID.trim(), ...details } });
                contact = Contacts[0];
            }
        } catch (error) {
            const message = error.Elements?.[0]?.ValidationErrors?.[0]?.Message
                ?? error.Message ?? error.message ?? 'Error updating contact in Xero.';
            return context.sendJson({ message }, 'error');
        }
        return context.sendJson(contact, 'out');
    }
};
