import { PeerAddress } from '@ethersphere/core-sdk'
import type { BeeRequestOptions, Peer, PingResponse, RemovePeerResponse, Topology } from '../types/index.js'
import { NodeAddresses } from '../types/debug.js'
import * as api from '../api/connectivity.js'
import { BeeArgumentError } from '../utils/error.js'
import type { BeeContext } from './context.js'

/**
 * Peer, topology and network connectivity operations.
 *
 * Accessed as `bee.connectivity`.
 */
export class Connectivity {
  constructor(private readonly context: BeeContext) {}

  /**
   * Pings the Bee node to see if there is a live Bee node on the given URL.
   *
   * @param requestOptions Options for making requests, such as timeouts, custom HTTP agents, headers, etc.
   * @throws If connection was not successful throw error
   */
  async checkConnection(requestOptions?: BeeRequestOptions): Promise<void> {
    return api.checkConnection(this.context.getRequestOptionsForCall(requestOptions))
  }

  /**
   * Pings the Bee node to see if there is a live Bee node on the given URL.
   *
   * @param requestOptions Options for making requests, such as timeouts, custom HTTP agents, headers, etc.
   * @returns true if successful, false on error
   */
  async isConnected(requestOptions?: BeeRequestOptions): Promise<boolean> {
    try {
      await this.checkConnection(requestOptions)
    } catch {
      return false
    }

    return true
  }

  /**
   * Checks the `/gateway` endpoint to see if the remote API is a gateway.
   *
   * Do note that this is not a standard way to check for gateway nodes,
   * but some of the gateway tooling expose this endpoint.
   *
   * @param requestOptions Options for making requests, such as timeouts, custom HTTP agents, headers, etc.
   */
  async isGateway(requestOptions?: BeeRequestOptions): Promise<boolean> {
    try {
      return await api.isGateway(this.context.getRequestOptionsForCall(requestOptions))
    } catch {
      return false
    }
  }

  /**
   * Fetches the overlay, underlay, Ethereum, and other addresses of the Bee node.
   *
   * @param requestOptions Options for making requests, such as timeouts, custom HTTP agents, headers, etc.
   */
  async getNodeAddresses(requestOptions?: BeeRequestOptions): Promise<NodeAddresses> {
    return api.getNodeAddresses(this.context.getRequestOptionsForCall(requestOptions))
  }

  /**
   * Fetches the list of blocked peers for this node.
   *
   * @param requestOptions Options for making requests, such as timeouts, custom HTTP agents, headers, etc.
   */
  async getBlocklist(requestOptions?: BeeRequestOptions): Promise<Peer[]> {
    return api.getBlocklist(this.context.getRequestOptionsForCall(requestOptions))
  }

  /**
   * Gets list of peers for this node.
   *
   * @param requestOptions Options for making requests, such as timeouts, custom HTTP agents, headers, etc.
   */
  async getPeers(requestOptions?: BeeRequestOptions): Promise<Peer[]> {
    return api.getPeers(this.context.getRequestOptionsForCall(requestOptions))
  }

  /**
   * Connects the Bee node to a peer by its underlay multiaddress, for example to reach a BPS broker
   * that is not yet among the node's peers. The peer's own `getNodeAddresses()` lists its underlays.
   *
   * Bee rejects the call with `500 already connected` when the peer is already connected, so check
   * {@link getPeers} for the peer's overlay first when the connection may already exist.
   *
   * @param multiaddress Underlay address of the peer, e.g. `/ip4/203.0.113.5/tcp/1634/p2p/QmPeerId`.
   * @param requestOptions Options for making requests, such as timeouts, custom HTTP agents, headers, etc.
   * @returns Overlay address of the connected peer.
   */
  async connect(multiaddress: string, requestOptions?: BeeRequestOptions): Promise<PeerAddress> {
    if (typeof multiaddress !== 'string' || !/^\/[^\s?#]+$/.test(multiaddress)) {
      throw new BeeArgumentError('multiaddress must start with "/" and contain no whitespace, "?" or "#"', multiaddress)
    }

    return api.connect(this.context.getRequestOptionsForCall(requestOptions), multiaddress)
  }

  /**
   * Disconnects from a specific peer.
   *
   * @param peer Overlay address of the peer to be removed.
   * @param requestOptions Options for making requests, such as timeouts, custom HTTP agents, headers, etc.
   */
  async removePeer(peer: PeerAddress | string, requestOptions?: BeeRequestOptions): Promise<RemovePeerResponse> {
    const address = new PeerAddress(peer)

    return api.removePeer(this.context.getRequestOptionsForCall(requestOptions), address)
  }

  /**
   * Fetches topology and connectivity information of the Bee node.
   *
   * @param requestOptions Options for making requests, such as timeouts, custom HTTP agents, headers, etc.
   */
  async getTopology(requestOptions?: BeeRequestOptions): Promise<Topology> {
    return api.getTopology(this.context.getRequestOptionsForCall(requestOptions))
  }

  /**
   * Pings a specific peer to check its availability.
   *
   * @param peer Overlay address of the peer to be pinged.
   * @param requestOptions Options for making requests, such as timeouts, custom HTTP agents, headers, etc.
   */
  async ping(peer: PeerAddress | string, requestOptions?: BeeRequestOptions): Promise<PingResponse> {
    const address = new PeerAddress(peer)

    return api.ping(this.context.getRequestOptionsForCall(requestOptions), address)
  }
}
