// SPDX-License-Identifier: MIT
pragma solidity 0.8.34;

contract TheNextToken {
    struct Entry {
        bytes32 fingerprint;
        bytes32 parent;
        address author;
        uint64 timestamp;
        bool relayOpen;
        string title;
        string uri;
        string body;
    }

    error DuplicateFingerprint();
    error InvalidTitle();
    error InvalidUri();
    error InvalidBody();
    error EmptyContent();
    error ControlCharacter();
    error InvalidUtf8();
    error EntryNotFound();
    error InvalidPagination();

    event Posted(
        uint256 indexed seq, bytes32 indexed fingerprint, bytes32 indexed parent,
        address author, bool relayOpen, string title, string uri, string body
    );

    Entry[] private entries;
    mapping(bytes32 => uint256) public seqByFingerprint;
    mapping(bytes32 => uint256[]) private children;

    function post(
        bytes32 fingerprint, bytes32 parent, string calldata title,
        string calldata uri, string calldata body, bool relayOpen
    ) external returns (uint256 seq) {
        if (bytes(title).length == 0 || bytes(title).length > 120) revert InvalidTitle();
        if (bytes(uri).length > 256) revert InvalidUri();
        if (bytes(body).length > 2048) revert InvalidBody();
        if (bytes(uri).length == 0 && bytes(body).length == 0) revert EmptyContent();
        validate(bytes(title), false);
        validate(bytes(uri), false);
        validate(bytes(body), true);

        if (fingerprint == 0) {
            fingerprint = sha256(abi.encodePacked(parent, "\n", title, "\n", uri, "\n", body));
        }
        if (seqByFingerprint[fingerprint] != 0) revert DuplicateFingerprint();

        entries.push(Entry(fingerprint, parent, msg.sender, uint64(block.timestamp), relayOpen, title, uri, body));
        seq = entries.length;
        seqByFingerprint[fingerprint] = seq;
        children[parent].push(seq);
        emit Posted(seq, fingerprint, parent, msg.sender, relayOpen, title, uri, body);
    }

    // Raw calldata can contain malformed strings. Reject overlong encodings,
    // surrogates and code points beyond U+10FFFF as well as bad continuations.
    function validate(bytes calldata text, bool multiline) private pure {
        for (uint256 i; i < text.length;) {
            uint8 b = uint8(text[i++]);
            if (b < 0x80) {
                if (multiline && (b == 9 || b == 10)) continue;
                if (b < 32 || b == 127) revert ControlCharacter();
                continue;
            }
            if (b < 0xc2 || b > 0xf4) revert InvalidUtf8();
            uint256 end = i + (b < 0xe0 ? 1 : b < 0xf0 ? 2 : 3);
            if (end > text.length) revert InvalidUtf8();
            uint8 first = uint8(text[i]);
            if ((b == 0xe0 && first < 0xa0) || (b == 0xed && first > 0x9f) ||
                (b == 0xf0 && first < 0x90) || (b == 0xf4 && first > 0x8f)) revert InvalidUtf8();
            while (i < end) {
                uint8 c = uint8(text[i++]);
                if (c < 0x80 || c > 0xbf) revert InvalidUtf8();
            }
        }
    }

    function count() external view returns (uint256) {
        return entries.length;
    }

    function get(uint256 seq) external view returns (Entry memory) {
        if (seq == 0 || seq > entries.length) revert EntryNotFound();
        return entries[seq - 1];
    }

    function childrenOf(bytes32 parent) external view returns (uint256[] memory) {
        return children[parent];
    }

    function list(uint256 offset, uint256 limit) external view returns (Entry[] memory page) {
        if (limit > 32) revert InvalidPagination();
        uint256 available = offset < entries.length ? entries.length - offset : 0;
        page = new Entry[](limit < available ? limit : available);
        for (uint256 i; i < page.length; ++i) page[i] = entries[offset + i];
    }
}
